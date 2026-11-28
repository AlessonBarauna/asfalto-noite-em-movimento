import { describe, expect, it } from 'vitest'
import * as THREE from 'three'
import { Coins, BIG_COIN_VALUE } from '../src/game/coins'

describe('Coins', () => {
  const lane = (i: number) => (i - 1) * 3.45
  it('recolhe as moedas da faixa em que o jogador está', () => {
    const scene = new THREE.Scene()
    const coins = new Coins(scene, new THREE.Texture())
    let got = 0
    // primeira fileira surge após ~45 m; random fixo → faixa 1 (x = 0)
    for (let i = 0; i < 400; i += 1) got += coins.update(1, 0.016, i * 0.016, { x: 0, z: 5.2, altitude: 0 }, lane, () => 0.5, 176, true).small
    expect(got).toBeGreaterThanOrEqual(5)
  })
  it('não recolhe quando o jogador está no ar', () => {
    const scene = new THREE.Scene()
    const coins = new Coins(scene, new THREE.Texture())
    let got = 0
    for (let i = 0; i < 400; i += 1) { const r = coins.update(1, 0.016, i * 0.016, { x: 0, z: 5.2, altitude: 3.5 }, lane, () => 0.5, 176, true); got += r.small + r.big }
    expect(got).toBe(0)
  })
  it('às vezes surge uma moeda grande de 100 créditos', () => {
    const scene = new THREE.Scene()
    const coins = new Coins(scene, new THREE.Texture())
    let big = 0
    for (let i = 0; i < 400; i += 1) big += coins.update(1, 0.016, i * 0.016, { x: 0, z: 5.2, altitude: 0 }, () => 0, () => 0.05, 176, true).big
    expect(big).toBeGreaterThanOrEqual(1)
    expect(BIG_COIN_VALUE).toBe(100)
  })
})
