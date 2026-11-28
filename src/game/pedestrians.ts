import * as THREE from 'three'
import { streetOf, type StreetId } from './city-streets'

const SLOTS = 10
const SPAN = 190
const NO_SIDEWALK: ReadonlyArray<StreetId> = ['canal', 'dunes']

const CLOTHES = ['#c0392b', '#2e86c1', '#27ae60', '#f1c40f', '#8e44ad', '#ecf0f1', '#e67e22', '#16a085', '#34495e', '#d35400']
const PANTS = ['#1f2a36', '#2b2b2f', '#3a4a63', '#4a3b2a']
const SKIN = ['#f0c8a0', '#d9a273', '#a9724a', '#7b4b2d', '#5a3520']

type Figure = { root: THREE.Group; legs: THREE.Object3D[]; arms: THREE.Object3D[]; head: THREE.Object3D }
type Slot = { kind: 'walk' | 'talk'; figures: Figure[]; z: number; dir: number; phase: number; side: number }

/**
 * Pedestres de baixo custo nas calçadas: uns caminham, outros ficam em pares conversando e
 * gesticulando. Voltam para o fundo da rua ao passar do jogador (reciclagem).
 */
export class Pedestrians {
  private readonly group = new THREE.Group()
  private readonly slots: Slot[] = []
  private readonly mats = new Map<string, THREE.MeshStandardMaterial>()
  private readonly torso = new THREE.BoxGeometry(0.44, 0.62, 0.26).translate(0, 1.1, 0)
  private readonly headGeo = new THREE.SphereGeometry(0.125, 10, 8)
  private readonly legGeo = new THREE.BoxGeometry(0.17, 0.82, 0.17).translate(0, -0.41, 0)
  private readonly armGeo = new THREE.BoxGeometry(0.1, 0.58, 0.1).translate(0, -0.29, 0)
  private enabled = true
  private t = 0

  constructor(scene: THREE.Scene, private readonly roadHalf: number, private readonly sidewalk: number, private readonly random: () => number) {
    scene.add(this.group)
    for (let i = 0; i < SLOTS; i += 1) {
      const kind = i % 3 === 0 ? 'talk' : 'walk'
      const figures = Array.from({ length: kind === 'talk' ? 2 : 1 }, () => this.figure())
      figures.forEach(f => this.group.add(f.root))
      this.slots.push({ kind, figures, z: 0, dir: 1, phase: random() * 6, side: 1 })
      this.place(this.slots[i], 20 - (i / SLOTS) * SPAN)
    }
  }

  private mat(color: string): THREE.MeshStandardMaterial {
    let m = this.mats.get(color)
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, emissive: color, emissiveIntensity: 0.22 })
      this.mats.set(color, m)
    }
    return m
  }

  private pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.random() * list.length)]
  }

  private figure(): Figure {
    const root = new THREE.Group()
    const shirt = this.mat(this.pick(CLOTHES))
    const pants = this.mat(this.pick(PANTS))
    const skin = this.mat(this.pick(SKIN))
    root.add(new THREE.Mesh(this.torso, shirt))
    const head = new THREE.Mesh(this.headGeo, skin)
    head.position.y = 1.56
    root.add(head)
    const legs = [-1, 1].map(s => {
      const leg = new THREE.Mesh(this.legGeo, pants)
      leg.position.set(s * 0.1, 0.8, 0)
      root.add(leg)
      return leg
    })
    const arms = [-1, 1].map(s => {
      const arm = new THREE.Mesh(this.armGeo, shirt)
      arm.position.set(s * 0.29, 1.38, 0)
      root.add(arm)
      return arm
    })
    return { root, legs, arms, head }
  }

  private place(slot: Slot, z: number): void {
    slot.z = z
    slot.side = this.random() < 0.5 ? -1 : 1
    slot.dir = this.random() < 0.5 ? -1 : 1
    const x = slot.side * (this.roadHalf + 0.3 + this.sidewalk * (0.3 + this.random() * 0.4))
    if (slot.kind === 'talk') {
      slot.figures[0].root.position.set(x - 0.38, 0.2, z)
      slot.figures[1].root.position.set(x + 0.38, 0.2, z)
      slot.figures[0].root.rotation.y = Math.PI / 2
      slot.figures[1].root.rotation.y = -Math.PI / 2
    } else {
      slot.figures[0].root.position.set(x, 0.2, z)
      slot.figures[0].root.rotation.y = slot.dir > 0 ? 0 : Math.PI
    }
  }

  /** Liga ou desliga conforme a rua da cidade (canal e dunas não têm calçada). */
  setCity(cityId: string): void {
    const kind = streetOf(cityId)
    this.enabled = !(kind && NO_SIDEWALK.includes(kind))
    this.group.visible = this.enabled
  }

  update(movement: number, dt: number): void {
    if (!this.enabled) return
    this.t += dt
    for (const slot of this.slots) {
      slot.z += movement
      if (slot.kind === 'walk') slot.z += slot.dir * 1.35 * dt
      if (slot.z > 30) this.place(slot, slot.z - SPAN)
      if (slot.kind === 'walk') {
        const f = slot.figures[0]
        const swing = Math.sin(this.t * 7 + slot.phase) * 0.65
        f.root.position.z = slot.z
        f.root.position.y = 0.2 + Math.abs(Math.sin(this.t * 7 + slot.phase)) * 0.03
        f.legs[0].rotation.x = swing
        f.legs[1].rotation.x = -swing
        f.arms[0].rotation.x = -swing * 0.8
        f.arms[1].rotation.x = swing * 0.8
      } else {
        slot.figures.forEach((f, i) => {
          f.root.position.z = slot.z
          const speaking = Math.sin(this.t * 0.9 + slot.phase + i * Math.PI) > 0
          f.arms[0].rotation.x = speaking ? -1.0 + Math.sin(this.t * 6 + i) * 0.4 : -0.1
          f.arms[1].rotation.x = speaking ? -0.7 + Math.sin(this.t * 5.3 + i * 2) * 0.4 : -0.05
          f.head.position.y = 1.56 + (speaking ? Math.sin(this.t * 9 + i) * 0.012 : 0)
          f.head.rotation.x = speaking ? Math.sin(this.t * 4 + i) * 0.12 : 0
        })
      }
    }
  }
}
