import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

import { GLB_CAR_LIST, type GlbCarDef, type GlbCarId } from './glb-car-list'

/** Carros realistas em glTF (licenças CC BY / CC BY-NC no README). Carregados só quando escolhidos na garagem. */
export const GLB_CARS: Record<string, GlbCarDef> = Object.fromEntries(GLB_CAR_LIST.map(c => [c.id, c]))
export const isGlbCar = (id: string): id is GlbCarId => id in GLB_CARS

const cache = new Map<string, Promise<THREE.Group>>()
const ready = new Map<string, THREE.Group>()

export function loadedGlbCar(id: GlbCarId, lod = false): THREE.Group | undefined {
  return ready.get(lod ? `t/${id}` : id)
}

/** Carrega uma vez (meshopt, ~1 MB) e normaliza: comprimento em metros, centrado, rodas no chão, frente em +Z. */
export function preloadGlbCar(id: GlbCarId, lod = false): Promise<THREE.Group> {
  const key = lod ? `t/${id}` : id
  let p = cache.get(key)
  if (!p) {
    const def = GLB_CARS[id]
    p = (async () => {
      const loader = new GLTFLoader()
      loader.setMeshoptDecoder(MeshoptDecoder)
      const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/${key}.glb`)
      const root = gltf.scene
      root.updateMatrixWorld(true)
      let box = new THREE.Box3().setFromObject(root)
      // Alguns modelos vêm deitados no eixo X; gira para que o comprimento fique em Z (a frente em +Z).
      const yaw = (def.yaw ?? (box.max.x - box.min.x > box.max.z - box.min.z ? Math.PI / 2 : 0)) + (def.flip ? Math.PI : 0)
      if (yaw) { root.rotation.y = yaw; root.updateMatrixWorld(true); box = new THREE.Box3().setFromObject(root) }
      const scale = def.length / (box.max.z - box.min.z)
      const wrapper = new THREE.Group()
      wrapper.add(root)
      wrapper.scale.setScalar(scale)
      wrapper.updateMatrixWorld(true)
      box = new THREE.Box3().setFromObject(wrapper)
      const c = box.getCenter(new THREE.Vector3())
      root.position.add(new THREE.Vector3(-c.x / scale, -box.min.y / scale, -c.z / scale))
      const outer = new THREE.Group()
      outer.add(wrapper)
      ready.set(key, outer)
      return outer
    })()
    p.catch(() => cache.delete(key)) // permite tentar de novo se a rede falhar
    cache.set(key, p)
  }
  return p
}

export type GlbCar = { group: THREE.Group; wheels: THREE.Object3D[] }

const GLASS = /^(?!.*(red|amber|orange|light|lamp|lens)).*(glass|vidrio|window|winsows|vitres)/i
const RED = /(red_glass|red_emis|tail_?light|Glass_-_Red|FUSIONluz|^M_Lights$)/i

export function createGlbCar(id: GlbCarId, base: THREE.Group, paint: THREE.ColorRepresentation, tint: { color: string; opacity: number }, light = false): GlbCar {
  const group = base.clone(true)
  const own = new Map<THREE.Material, THREE.Material>()
  const color = new THREE.Color(paint)
  const paintRe = GLB_CARS[id].paint
  group.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    node.castShadow = !light
    let mat = own.get(node.material)
    if (!mat) { mat = (node.material as THREE.Material).clone(); own.set(node.material, mat) }
    node.material = mat
    const m = mat as THREE.MeshStandardMaterial
    if (paintRe?.test(m.name)) {
      if (!GLB_CARS[id].mul) m.map = null // o atlas de cores do modelo cede lugar à tinta escolhida na garagem
      m.color.copy(color)
      m.envMapIntensity = 1.5
      m.roughness = Math.min(m.roughness, 0.35)
      m.metalness = Math.max(m.metalness, 0.55)
    } else if (GLASS.test(m.name) && !paintRe?.test(m.name)) {
      m.color.set(tint.color); m.transparent = true; m.opacity = tint.opacity; m.envMapIntensity = 2
    } else if (RED.test(m.name) || m.name === 'M_Lights') {
      m.emissive.set('#ff1a14'); m.emissiveIntensity = 1.4
    }
  })
  if (light) return { group, wheels: [] } // trânsito: sem pivôs de roda
  // Sedan: junta pneu + roda de cada lado num pivô para girar; o Cutlass traz as quatro rodas numa só malha.
  const wheels: THREE.Object3D[] = []
  group.updateMatrixWorld(true)
  const parts: THREE.Object3D[] = []
  group.traverse(n => { if (/^generic-(tire-low|wheel)/.test(n.name)) parts.push(n) })
  const buckets = new Map<string, THREE.Object3D[]>()
  for (const p of parts) {
    const c = new THREE.Box3().setFromObject(p).getCenter(new THREE.Vector3())
    const key = `${c.x > 0 ? 'R' : 'L'}${c.z > 0 ? 'F' : 'B'}`
    buckets.set(key, [...(buckets.get(key) ?? []), p])
  }
  for (const [key, list] of buckets) {
    const box = new THREE.Box3()
    for (const p of list) box.expandByObject(p)
    const center = box.getCenter(new THREE.Vector3())
    const pivot = new THREE.Group()
    pivot.name = `glb-wheel-${key}`
    const host = list[0].parent ?? group
    host.worldToLocal(center)
    pivot.position.copy(center)
    host.add(pivot)
    for (const p of list) pivot.attach(p)
    wheels.push(pivot)
  }
  return { group, wheels }
}

export type GlbCustom = { rimColor: string; lamp: string; spoiler: string; suspension: string; exhaust: string; paint: THREE.ColorRepresentation }

const GENERIC_RIM = /(rim|jante|alloy|hub)/i
const NOT_RIM = /(tire|tyre|pneu|brake|glass)/i

/** Aplica ao carro realista as opções da garagem: aros, faróis, rebaixamento, aerofólio e escapamento. */
export function customizeGlbCar(id: GlbCarId, car: THREE.Group, o: GlbCustom): void {
  const def = GLB_CARS[id]
  const rimRe = def.rim
  car.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    const m = node.material as THREE.MeshStandardMaterial
    if (rimRe ? rimRe.test(m.name) : GENERIC_RIM.test(m.name) && !NOT_RIM.test(m.name)) {
      m.color.set(o.rimColor)
      m.map = null
    } else if (/head(light|lamp)|farol|faro\b/i.test(m.name) && m.emissive) {
      m.emissive.set(o.lamp)
      m.emissiveIntensity = 1.6
    }
  })
  car.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(car)
  const width = box.max.x - box.min.x
  const rearZ = box.min.z
  const height = box.max.y - box.min.y
  const drop = o.suspension === 'slammed' ? 0.1 : o.suspension === 'lowered' ? 0.05 : 0
  const extras = new THREE.Group()
  extras.name = 'glb-garage-extras'
  if (o.spoiler === 'street') {
    const mat = new THREE.MeshStandardMaterial({ color: '#111417', roughness: 0.4, metalness: 0.5 })
    const y = box.min.y + height * 0.76
    const blade = new THREE.Mesh(new THREE.BoxGeometry(width * 0.8, 0.045, 0.26), mat)
    blade.position.set(0, y, rearZ + 0.32)
    extras.add(blade)
    for (const side of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.14, 0.07), mat)
      post.position.set(side * width * 0.3, y - 0.08, rearZ + 0.34)
      extras.add(post)
    }
  }
  if (o.exhaust !== 'stock') {
    const mat = new THREE.MeshStandardMaterial({ color: '#aeb8bd', metalness: 0.94, roughness: 0.18 })
    const xs = o.exhaust === 'dual' ? [-width * 0.27, width * 0.27] : [width * 0.27]
    for (const x of xs) {
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.08, 0.2, 16), mat)
      tip.rotation.x = Math.PI / 2
      tip.position.set(x, box.min.y + 0.3, rearZ + 0.02)
      extras.add(tip)
    }
  }
  car.add(extras)
  car.position.y -= drop
}
