import { describe, expect, it } from 'vitest'
import { glbIdFor, LEGACY_TO_GLB } from '../src/game/glb-cars'
import { GLB_CAR_LIST } from '../src/game/glb-car-list'

describe('carros antigos → modelos realistas', () => {
  it('cada equivalente existe no catálogo', () => {
    const ids = new Set<string>(GLB_CAR_LIST.map(c => c.id))
    for (const glb of Object.values(LEGACY_TO_GLB)) expect(ids.has(glb)).toBe(true)
  })
  it('resolve Gol, Uno, Onix e HB20 e mantém os demais', () => {
    expect(glbIdFor('gol-g5')).toBe('gol-g5-real')
    expect(glbIdFor('uno')).toBe('uno-2001')
    expect(glbIdFor('versa')).toBe('versa')
    expect(glbIdFor('palio')).toBeUndefined()
  })
})
