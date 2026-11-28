import * as THREE from 'three'

const LINE_COINS = 6
const SPACING = 3.6

/**
 * Moedas na pista: aparecem em fileiras numa faixa, vêm na direção do jogador e são
 * recolhidas ao passar por elas (quem está pulando ou voando passa por cima).
 */
export class Coins {
  private readonly items: THREE.Mesh[] = []
  private gap = 45
  private readonly geometry = new THREE.CylinderGeometry(0.38, 0.38, 0.09, 22).rotateZ(Math.PI / 2)
  private readonly material = new THREE.MeshBasicMaterial({ color: '#ffc928', toneMapped: false })
  private readonly rim = new THREE.MeshBasicMaterial({ color: '#fff0a8', toneMapped: false })
  private readonly halo: THREE.SpriteMaterial

  constructor(private readonly scene: THREE.Scene, glow: THREE.Texture) {
    this.halo = new THREE.SpriteMaterial({ map: glow, color: '#ffb81c', transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })
  }

  reset(): void {
    for (const item of this.items) this.scene.remove(item)
    this.items.length = 0
    this.gap = 45
  }

  private spawn(x: number, z: number): void {
    const coin = new THREE.Mesh(this.geometry, this.material)
    const edge = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.035, 6, 20).rotateY(Math.PI / 2), this.rim)
    const glow = new THREE.Sprite(this.halo)
    glow.scale.set(1.5, 1.5, 1)
    coin.add(edge, glow)
    coin.position.set(x, 1.0, z)
    this.scene.add(coin)
    this.items.push(coin)
  }

  /** Avança as moedas; devolve quantas foram recolhidas neste quadro. */
  update(movement: number, dt: number, elapsed: number, player: { x: number; z: number; altitude: number }, laneX: (lane: number) => number, random: () => number, spawnZ: number, active: boolean): number {
    if (active) {
      this.gap -= movement
      if (this.gap <= 0) {
        this.gap = 85 + random() * 80
        const x = laneX(Math.floor(random() * 3))
        for (let i = 0; i < LINE_COINS; i += 1) this.spawn(x, -spawnZ - i * SPACING)
      }
    }
    let taken = 0
    for (let i = this.items.length - 1; i >= 0; i -= 1) {
      const coin = this.items[i]
      coin.position.z += movement
      coin.rotation.y += dt * 5
      coin.position.y = 1.0 + Math.sin(elapsed * 4 + coin.position.z * 0.3) * 0.1
      const hit = active && Math.abs(coin.position.z - player.z) < 1.5 && Math.abs(coin.position.x - player.x) < 1.45 && player.altitude < 2
      if (hit) taken += 1
      if (hit || coin.position.z > player.z + 8) {
        this.scene.remove(coin)
        this.items.splice(i, 1)
      }
    }
    return taken
  }
}
