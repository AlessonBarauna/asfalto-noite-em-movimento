import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js'

import { GLB_CAR_LIST, type GlbCarDef, type GlbCarId } from './glb-car-list'

/** Carros realistas em glTF (licenças CC BY / CC BY-NC no README). Carregados só quando escolhidos na garagem. */
export const GLB_CARS: Record<string, GlbCarDef> = Object.fromEntries(GLB_CAR_LIST.map(c => [c.id, c]))
export const isGlbCar = (id: string): id is GlbCarId => id in GLB_CARS

/** Carros antigos feitos no código passam a usar o modelo realista equivalente. */
export const LEGACY_TO_GLB: Readonly<Record<string, GlbCarId>> = {
  'gol-g5': 'gol-g5-real',
  uno: 'uno-2001',
  onix: 'onix-2024',
  hb20: 'hb20-2025',
}

/** Id do modelo realista a usar para um carro do jogador (o próprio, ou o equivalente do legado). */
export function glbIdFor(model: string): GlbCarId | undefined {
  if (isGlbCar(model)) return model
  return LEGACY_TO_GLB[model]
}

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
  return { group, wheels: buildWheels(group) }
}

const WHEEL_MATERIAL = /(tire|tyre|pneu|luntai|lunta|wheel|rim|roda|jante|hub|disc|disk|brake|caliper|alloy)/i
const WHEEL_SKIP = /(glass|light|arch|well|spare|steering|cover|vidro)/i
export const TIRE_MATERIAL = /(tire|tyre|pneu|luntai|lunta|rubber|brake|disc|disk|caliper)/i

/**
 * Separa as rodas da malha: divide os triângulos dos materiais de roda/pneu por canto do carro
 * e cria um pivô por roda (no espaço do carro, eixo X), para girarem e aceitarem a cor dos aros.
 */
function buildWheels(group: THREE.Group): THREE.Object3D[] {
  group.updateMatrixWorld(true)
  const inv = new THREE.Matrix4().copy(group.matrixWorld).invert()
  const box = new THREE.Box3().setFromObject(group)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const meshes: THREE.Mesh[] = []
  group.traverse(n => {
    if (!(n instanceof THREE.Mesh)) return
    const name = (n.material as THREE.Material).name
    if (WHEEL_MATERIAL.test(name) && !WHEEL_SKIP.test(name)) meshes.push(n)
  })
  type Piece = { mesh: THREE.Mesh; geo: THREE.BufferGeometry }
  const corners = new Map<string, Piece[]>()
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), mid = new THREE.Vector3()
  for (const mesh of meshes) {
    const src = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry
    const pos = src.getAttribute('position')
    const nor = src.getAttribute('normal')
    const uv = src.getAttribute('uv')
    const rel = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld)
    const normalMat = new THREE.Matrix3().getNormalMatrix(rel)
    const buckets = new Map<string, number[]>()
    for (let t = 0; t < pos.count; t += 3) {
      a.fromBufferAttribute(pos, t).applyMatrix4(rel)
      b.fromBufferAttribute(pos, t + 1).applyMatrix4(rel)
      c.fromBufferAttribute(pos, t + 2).applyMatrix4(rel)
      mid.copy(a).add(b).add(c).multiplyScalar(1 / 3)
      let key = 'rest'
      if (Math.abs(mid.x - center.x) > size.x * 0.28 && Math.abs(mid.z - center.z) > size.z * 0.18 && mid.y < box.min.y + size.y * 0.5) {
        key = `${mid.x > center.x ? 'R' : 'L'}${mid.z > center.z ? 'F' : 'B'}`
      }
      const list = buckets.get(key)
      if (list) list.push(t)
      else buckets.set(key, [t])
    }
    const build = (tris: number[], toCar: boolean): THREE.BufferGeometry => {
      const g = new THREE.BufferGeometry()
      const p = new Float32Array(tris.length * 9)
      const n = nor ? new Float32Array(tris.length * 9) : undefined
      const u = uv ? new Float32Array(tris.length * 6) : undefined
      tris.forEach((t, i) => {
        for (let k = 0; k < 3; k += 1) {
          const v = a.fromBufferAttribute(pos, t + k)
          if (toCar) v.applyMatrix4(rel)
          p.set([v.x, v.y, v.z], i * 9 + k * 3)
          if (n && nor) { const w = b.fromBufferAttribute(nor, t + k); if (toCar) w.applyMatrix3(normalMat).normalize(); n.set([w.x, w.y, w.z], i * 9 + k * 3) }
          if (u && uv) u.set([uv.getX(t + k), uv.getY(t + k)], i * 6 + k * 2)
        }
      })
      g.setAttribute('position', new THREE.BufferAttribute(p, 3))
      if (n) g.setAttribute('normal', new THREE.BufferAttribute(n, 3))
      if (u) g.setAttribute('uv', new THREE.BufferAttribute(u, 2))
      return g
    }
    for (const [key, tris] of buckets) {
      if (key === 'rest') continue
      corners.set(key, [...(corners.get(key) ?? []), { mesh, geo: build(tris, true) }])
    }
    const rest = buckets.get('rest')
    if (buckets.size > (rest ? 1 : 0)) {
      if (rest && rest.length) mesh.geometry = build(rest, false)
      else mesh.visible = false
    }
  }
  const wheels: THREE.Object3D[] = []
  for (const [key, pieces] of corners) {
    const wb = new THREE.Box3()
    for (const piece of pieces) { piece.geo.computeBoundingBox(); wb.union(piece.geo.boundingBox as THREE.Box3) }
    if (wb.max.y - wb.min.y < 0.3) continue // sobra de freio/peça pequena, não é uma roda
    const pivot = new THREE.Group()
    pivot.name = `glb-wheel-${key}`
    const wc = wb.getCenter(new THREE.Vector3())
    pivot.position.copy(wc)
    for (const piece of pieces) {
      piece.geo.translate(-wc.x, -wc.y, -wc.z)
      const m = new THREE.Mesh(piece.geo, piece.mesh.material)
      m.castShadow = piece.mesh.castShadow
      pivot.add(m)
    }
    group.add(pivot)
    wheels.push(pivot)
  }
  return wheels
}

export type GlbCustom = { rimColor: string; lamp: string; spoiler: string; suspension: string; exhaust: string; paint: THREE.ColorRepresentation }

const GENERIC_RIM = /(rim|jante|alloy|hub)/i
const NOT_RIM = /(tire|tyre|pneu|brake|glass)/i

/** Aplica ao carro realista as opções da garagem: aros, faróis, rebaixamento, aerofólio e escapamento. */
export function customizeGlbCar(id: GlbCarId, car: THREE.Group, o: GlbCustom): void {
  const def = GLB_CARS[id]
  const rimRe = def.rim
  // roda com um material só (pneu + aro juntos): pintar deixaria o pneu colorido, então não recolore
  let hasTire = false
  car.traverse(node => {
    if (node instanceof THREE.Mesh && node.parent?.name.startsWith('glb-wheel-') && /(tire|tyre|pneu|luntai|lunta|rubber)/i.test((node.material as THREE.Material).name)) hasTire = true
  })
  car.traverse(node => {
    if (!(node instanceof THREE.Mesh)) return
    const m = node.material as THREE.MeshStandardMaterial
    const inWheel = node.parent?.name.startsWith('glb-wheel-') ?? false
    const isRim = rimRe ? rimRe.test(m.name) : inWheel ? hasTire && !TIRE_MATERIAL.test(m.name) : GENERIC_RIM.test(m.name) && !NOT_RIM.test(m.name)
    if (isRim) {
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

/** Baixa em segundo plano, um de cada vez, os modelos dos carros do jogador para a garagem abrir sem esperar. */
export async function warmGlbCars(models: readonly string[]): Promise<void> {
  for (const model of models) {
    const id = glbIdFor(model)
    if (!id || loadedGlbCar(id)) continue
    try { await preloadGlbCar(id) } catch { /* tenta de novo quando o jogador escolher */ }
    await new Promise(resolve => setTimeout(resolve, 900))
  }
}
