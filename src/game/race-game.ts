import { cityRain } from './career/difficulty'
import { defaultPowerLevels, powerDuration, type PowerLevels, CLEAR_REMOVES, FIRST_PICKUP_DISTANCE, POWERS, POWER_IDS, nextPickupGap, pickPower, powerFraction, type PowerId } from './powers'
import * as THREE from 'three'
import type { Audio } from '../engine/audio'
import { Soundscape } from '../engine/soundscape'
import type { Input } from '../engine/input'
import type { Renderer } from '../engine/renderer'
import { RACE_CONFIG } from './race-config'
import { calculateScore, clampSteering, cruiseSpeed, hasTrafficSpawnGap, laneCenter, steerSpeedFactor, levelForDistance, trafficDifficultyByDistance, trafficSpeedFactor, trafficWaveSizeByDistance } from './race-rules'
import type { TrafficKind } from './race-rules'
import { RaceWorld } from './race-world'
import { createGolG5Model } from './gol-g5'
import { BRAZILIAN_TRAFFIC_MODELS, createBrazilianTrafficVehicle, type BrazilianTrafficModel } from './traffic-vehicles'
import { tuning } from './tuning'
import { applyGarageVisuals } from './garage-visuals'
import { PowerFx } from './power-fx'
import { Coins, BIG_COIN_VALUE } from './coins'
import { Pedestrians } from './pedestrians'
import { createCockpit } from './cockpit'
import { Effects } from './fx'
import { createSupercar, loadedSupercar } from './supercar'
import { trafficCarsForStage, type GlbCarId } from './glb-car-list'
import { countryOfCity } from './career/world'
import { customizeGlbCar, createGlbCar, glbIdFor, loadedGlbCar, preloadGlbCar } from './glb-cars'
import { TINT_OPTIONS, WHEEL_OPTIONS } from './economy'
import type { ScenarioId } from './scenarios'
import type { PlayerVehicleId } from '../engine/save'
import { glowTexture, streakTexture } from './visuals/textures'

export type RaceSnapshot = {
  score: number
  distance: number
  speedKmh: number
  lives: number
  nearMisses: number
  coins: number
  nitro: number
  elapsed: number
  level: number
  carsJumped: number
  hits: number
  power: { label: string; color: string; fraction: number } | null
  mode: 'title' | 'playing' | 'paused' | 'ended'
}

export type RaceResult = { score: number; distance: number; nearMisses: number; carsJumped: number; hits: number; city: string; seconds: number; unranked: boolean }
type TrafficCar = { root: THREE.Group; kind: TrafficKind; lane: number; active: boolean; tagged: boolean; speedFactor: number; width: number; length: number; height: number; jumped: boolean; slot: number; modelId?: string; paint: THREE.Color }

/** Pulo: ~1,9 m de altura e ~0,9 s no ar — passa por cima de carros comuns. */
const JUMP_SPEED = 8.6
const JUMP_GRAVITY = 19

const PLAYER_PAINT = new THREE.Color('#4a5052')
const TRAFFIC_PAINTS = ['#cbd0cc', '#395571', '#a3482d', '#666a70', '#aa9d7b', '#263f42', '#ddd5c7'].map(color => new THREE.Color(color))

/** Single-player traffic dodger: forward motion is expressed by scrolling the road and oncoming traffic. */
export class RaceGame {
  readonly world: RaceWorld
  readonly camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.1, 520)
  mode: RaceSnapshot['mode'] = 'title'
  result?: RaceResult
  private readonly player = new THREE.Group()
  private readonly playerVisual = new THREE.Group()
  private readonly traffic: TrafficCar[] = []
  private readonly random = seeded(717)
  private crashBuffer?: AudioBuffer
  private engineBuffer?: AudioBuffer
  private engineVoice?: AudioBufferSourceNode
  private x = 0
  private speed = cruiseSpeed(0)
  private steer = 0
  private distance = 0
  private elapsed = 0
  private lives: number = RACE_CONFIG.startingLives
  private nearMisses = 0
  private power: PowerId | null = null
  private bonusDistance = 0
  private bonusNearMisses = 0
  private powerTimer = 0
  private powerTotal = 1
  private powerLevels: PowerLevels = defaultPowerLevels()
  private flyY = 0
  private altitude = 0
  private coinField!: Coins
  private pedestrians!: Pedestrians
  private coinCount = 0
  private coinCredits = 0
  private coinStreak = 0
  private coinStreakTimer = 0
  private cockpit = false
  private cockpitRig?: ReturnType<typeof createCockpit>
  private pickupGap = FIRST_PICKUP_DISTANCE
  private readonly pickups: Array<{ mesh: THREE.Group; id: PowerId }> = []
  private readonly pickupProtos = new Map<PowerId, THREE.Group>()
  private aura!: THREE.Mesh
  private readonly wings = new THREE.Group()
  private carsJumped = 0
  private hits = 0
  private scenarioId: ScenarioId = 'cidade'
  private trafficBoost = 1
  private spawnTimer = 0.9
  private invulnerable = 0
  private boostTimer = 0
  private boostCooldown = 0
  private hitShake = 0
  private cameraX = 0
  private readonly effects = new Effects()
  private readonly glow = glowTexture()
  private readonly streak = streakTexture()
  private readonly powerFx = new PowerFx(this.glow, this.streak)
  private readonly carLights = new THREE.Group()
  private readonly headSpots: THREE.SpotLight[] = []
  private readonly tailGlows: THREE.Sprite[] = []
  private readonly nitroFlames: THREE.Sprite[] = []
  private rainOn = true
  private hitFlash = 0
  private fovBoost = 0
  private garageView = false
  private readonly sound: Soundscape
  private jumpY = 0
  private jumpV = 0
  private jumpCooldown = 0
  private lastLevel = 1
  private garageYaw = 0.6
  private garagePitch = 0.2
  private garageDist = 8.2

  constructor(
    private readonly renderer: Renderer,
    private readonly input: Input,
    private readonly audio: Audio,
    sounds: { crash?: AudioBuffer; engine?: AudioBuffer; playerVehicle?: PlayerVehicleId; scenario?: ScenarioId; playerPaint?: string; playerWheels?: string; playerTint?: string; playerSpoiler?: string; playerSuspension?: string; playerExhaust?: string; playerHeadlights?: string } = {},
  ) {
    this.world = new RaceWorld(renderer.gl, renderer.shadowMapSize)
    this.crashBuffer = sounds.crash
    this.engineBuffer = sounds.engine
    this.world.scene.add(this.player)
    this.player.add(this.playerVisual)
    const initialCar = this.buildPlayerCar(sounds.playerVehicle ?? 'gol-g5', sounds.playerPaint ?? PLAYER_PAINT, sounds.playerWheels ?? 'alloy', sounds.playerTint ?? 'smoke', sounds.playerSpoiler ?? 'none', sounds.playerSuspension ?? 'stock', sounds.playerExhaust ?? 'stock', sounds.playerHeadlights ?? 'halogen')
    this.playerVisual.add(initialCar)
    const startModel = sounds.playerVehicle ?? 'gol-g5'
    const startGlb = glbIdFor(startModel)
    // O carro inicial realista é baixado em seguida; assim o modelo antigo some assim que o novo chega.
    if (startGlb && !loadedGlbCar(startGlb)) this.setPlayerVehicle(startModel, String(sounds.playerPaint ?? PLAYER_PAINT), sounds.playerWheels ?? 'alloy', sounds.playerTint ?? 'smoke', sounds.playerSpoiler ?? 'none', sounds.playerSuspension ?? 'stock', sounds.playerExhaust ?? 'stock', sounds.playerHeadlights ?? 'halogen')
    this.player.rotation.y = Math.PI // The player car faces +Z; rotate it toward the road's -Z direction.
    this.player.position.set(0, 0.02, RACE_CONFIG.playerZ)
    this.createTrafficPool()
    this.applyTrafficTier()
    this.createCarLights()
    this.createPowerVisuals()
    this.coinField = new Coins(this.world.scene, this.glow)
    this.pedestrians = new Pedestrians(this.world.scene, RACE_CONFIG.roadHalfWidth, 4.2, this.random)
    this.world.scene.add(this.effects.mesh)
    this.sound = new Soundscape(audio)
    this.sound.start()
    this.setScenario(sounds.scenario ?? 'cidade')
    window.addEventListener('keydown', event => { if (event.code === 'KeyR' && !event.repeat && renderer.rainAllowed) this.setRain(!this.rainOn) })
    this.camera.position.set(0, 5.2, RACE_CONFIG.playerZ + 12.6)
    this.camera.lookAt(0, 1.2, -19)
  }

  private playerWheels: THREE.Object3D[] = []
  private wheelSpin = 0
  private pitchLoad = 0
  private wantedVehicle = ''

  private buildPlayerCar(model: PlayerVehicleId, paint: THREE.ColorRepresentation, wheels: string, tint: string, spoiler: string, suspension: string, exhaust: string, headlights: string): THREE.Group {
    this.playerWheels = []
    const glbId = glbIdFor(model)
    const glb = glbId ? loadedGlbCar(glbId) : undefined
    if (glb && glbId) {
      const tintOpt = TINT_OPTIONS.find(o => o.id === tint) ?? TINT_OPTIONS[0]
      const car = createGlbCar(glbId, glb, paint, { color: tintOpt.color, opacity: tint === 'dark' ? 0.92 : tint === 'light' ? 0.5 : 0.75 })
      this.playerWheels = car.wheels
      customizeGlbCar(glbId, car.group, {
        rimColor: WHEEL_OPTIONS.find(o => o.id === wheels)?.color ?? WHEEL_OPTIONS[0].color,
        lamp: headlights === 'led' ? '#bfe3ff' : headlights === 'xenon' ? '#e6f0ff' : '#fff1c9',
        spoiler, suspension, exhaust, paint,
      })
      return car.group
    }
    const template = model === 'supercar' ? loadedSupercar() : undefined
    if (template) {
      const car = createSupercar(template, paint)
      this.playerWheels = car.wheels
      const rimColor = WHEEL_OPTIONS.find(o => o.id === wheels)?.color ?? WHEEL_OPTIONS[0].color
      const glassTint = TINT_OPTIONS.find(o => o.id === tint)?.color ?? TINT_OPTIONS[0].color
      const lamp = headlights === 'led' ? '#bfe3ff' : headlights === 'xenon' ? '#e6f0ff' : '#fff1c9'
      car.group.traverse(node => {
        if (!(node instanceof THREE.Mesh)) return
        const mat = node.material as THREE.MeshStandardMaterial
        if (/^Rim/.test(mat.name)) mat.color.set(rimColor)
        else if (mat.name === 'Glass') { mat.color.set(glassTint); mat.transparent = true; mat.opacity = tint === 'dark' ? 0.92 : tint === 'light' ? 0.55 : 0.78 }
        else if (mat.name === 'Headlight') mat.emissive.set(lamp)
      })
      return car.group
    }
    const car = model === 'gol-g5' || model === 'supercar' ? createGolG5Model(paint) : createBrazilianTrafficVehicle(model as BrazilianTrafficModel, paint)
    applyGarageVisuals(car, wheels, tint, spoiler, suspension, exhaust, headlights)
    return car
  }

  setPlayerVehicle(model: PlayerVehicleId, paint = '#4a5052', wheels = 'alloy', tint = 'smoke', spoiler = 'none', suspension = 'stock', exhaust = 'stock', headlights = 'halogen'): void {
    this.playerVisual.clear()
    this.playerVisual.add(this.buildPlayerCar(model, paint, wheels, tint, spoiler, suspension, exhaust, headlights))
    this.wantedVehicle = `${model}|${paint}|${wheels}|${tint}|${spoiler}|${suspension}|${exhaust}|${headlights}`
    const glbId = glbIdFor(model)
    if (glbId && !loadedGlbCar(glbId)) {
      // O modelo é baixado só quando escolhido; enquanto isso fica o Gol, e a troca acontece ao terminar.
      const wanted = this.wantedVehicle
      void preloadGlbCar(glbId).then(() => {
        if (this.wantedVehicle === wanted) this.setPlayerVehicle(model, paint, wheels, tint, spoiler, suspension, exhaust, headlights)
      }).catch(() => undefined)
    }
  }

  /** While the garage is open the camera orbits the car and frames it beside the side panel. */
  setGarageView(on: boolean): void {
    if (on === this.garageView) return
    this.garageView = on
    if (on) this.resetGarageView()
    else this.camera.clearViewOffset()
  }

  resetGarageView(): void {
    this.garageYaw = 0.6
    this.garagePitch = 0.2
    this.garageDist = 8.2
  }

  /** Arrasto do mouse/dedo: gira em volta do carro e inclina a câmera (sem rotação automática). */
  garageOrbit(dx: number, dy: number): void {
    this.garageYaw -= dx * 0.0085
    this.garagePitch = THREE.MathUtils.clamp(this.garagePitch + dy * 0.006, -0.05, 1.0)
  }

  garageZoom(delta: number): void {
    this.garageDist = THREE.MathUtils.clamp(this.garageDist * Math.exp(delta * 0.0012), 4.2, 14)
  }

  /** Contratos de carga valiosa deixam o trânsito mais denso (multiplicador sobre a frequência). */
  setTrafficBoost(multiplier: number): void {
    this.trafficBoost = Math.max(1, Math.min(2, multiplier))
  }

  get city(): ScenarioId {
    return this.scenarioId
  }

  /** Visual de uma cidade do mapa: tema-base + clima + monumentos reais. */
  setCity(cityId: string, theme: ScenarioId): void {
    this.scenarioId = theme
    const scenario = this.world.setCity(cityId, theme)
    this.pedestrians.setCity(cityId)
    this.applyTrafficTier(cityId)
    const rain = cityRain(cityId, scenario.rain) && this.renderer.rainAllowed
    this.setRain(rain)
    this.sound.setScene(theme, rain)
  }

  setScenario(id: ScenarioId): void {
    this.scenarioId = id
    const scenario = this.world.setScenario(id)
    this.setRain(scenario.rain && this.renderer.rainAllowed)
    this.sound.setScene(id, scenario.rain && this.renderer.rainAllowed)
  }

  setRain(on: boolean): void {
    this.rainOn = on
    this.world.setRain(on)
  }

  start(): void {
    tuning.activate('run')
    this.stopEngine()
    this.world.reset()
    this.mode = 'playing'
    this.result = undefined
    this.x = 0
    this.speed = cruiseSpeed(0)
    this.steer = 0
    this.distance = 0
    this.elapsed = 0
    this.lives = RACE_CONFIG.startingLives
    this.nearMisses = 0
    this.bonusDistance = 0
    this.bonusNearMisses = 0
    this.coinCount = 0
    this.coinCredits = 0
    this.coinStreak = 0
    this.coinField.reset()
    this.carsJumped = 0
    this.hits = 0
    this.clearPowers()
    this.spawnTimer = 0.95
    this.invulnerable = 0
    this.boostTimer = 0
    this.boostCooldown = 0
    this.hitShake = 0
    this.hitFlash = 0
    this.jumpY = 0
    this.jumpV = 0
    this.jumpCooldown = 0
    this.lastLevel = 1
    this.effects.clear()
    this.player.position.x = 0
    this.player.visible = true
    for (const car of this.traffic) {
      car.active = false
      car.root.visible = false
    }
    this.audio.unlock()
    this.audio.play('ui')
    if (this.engineBuffer) {
      try { this.engineVoice = this.audio.playBuffer(this.engineBuffer, 'sfx', true) } catch { this.engineVoice = undefined }
    }
  }

  pause(): void {
    if (this.mode !== 'playing') return
    this.mode = 'paused'
    this.stopEngine()
  }

  resume(): void {
    if (this.mode !== 'paused') return
    this.mode = 'playing'
    if (this.engineBuffer) {
      try { this.engineVoice = this.audio.playBuffer(this.engineBuffer, 'sfx', true) } catch { this.engineVoice = undefined }
    }
  }

  toTitle(): void {
    this.stopEngine()
    this.mode = 'title'
    this.player.visible = true
    for (const car of this.traffic) {
      car.active = false
      car.root.visible = false
    }
  }

  step(dt: number): void {
    if (this.mode !== 'playing') return
    this.elapsed += dt
    this.invulnerable = Math.max(0, this.invulnerable - dt)
    this.boostCooldown = Math.max(0, this.boostCooldown - dt)
    this.boostTimer = Math.max(0, this.boostTimer - dt)
    this.hitShake = Math.max(0, this.hitShake - dt * 2.5)
    this.hitFlash = Math.max(0, this.hitFlash - dt * 2.2)

    if (this.input.consume('dash') && this.boostCooldown <= 0) {
      this.boostTimer = RACE_CONFIG.boostDuration
      this.boostCooldown = RACE_CONFIG.boostCooldown
      this.audio.play('dash')
      this.sound.nitro()
    }

    // Pulo: sobe rápido, cai com gravidade; durante o salto o carro passa por cima do trânsito.
    this.jumpCooldown = Math.max(0, this.jumpCooldown - dt)
    if (this.input.consume('jump') && this.jumpY <= 0 && this.jumpCooldown <= 0) {
      this.jumpV = JUMP_SPEED
      this.sound.jump()
    }
    if (this.jumpV !== 0 || this.jumpY > 0) {
      this.jumpV -= JUMP_GRAVITY * dt
      this.jumpY += this.jumpV * dt
      if (this.jumpY <= 0) {
        this.jumpY = 0
        this.jumpV = 0
        this.jumpCooldown = 0.25
        this.sound.land()
        this.effects.burst(new THREE.Vector3(this.x, 0.15, RACE_CONFIG.playerZ), '#cfd8dc', 10, 3)
      }
    }
    // Poderes: o orbe vale por alguns segundos; as asas mantêm o carro no alto.
    this.powerTimer = Math.max(0, this.powerTimer - dt)
    if (this.power && this.powerTimer <= 0) this.endPower()
    // Nitro infinito: o turbo fica sempre aceso e a recarga não corre
    if (this.power === 'turbo') { this.boostTimer = Math.max(this.boostTimer, 0.25); this.boostCooldown = 0 }
    const flying = this.power === 'wings'
    this.flyY = THREE.MathUtils.damp(this.flyY, flying ? 3.5 + Math.sin(this.elapsed * 3) * 0.18 : 0, flying ? 3 : 4.5, dt)
    this.altitude = Math.max(this.jumpY, this.flyY)
    this.updatePowerVisuals(dt)
    this.player.position.y = this.altitude
    this.playerVisual.rotation.x = THREE.MathUtils.clamp(this.jumpV * 0.011, -0.11, 0.11)

    const level = levelForDistance(this.distance)
    if (level > this.lastLevel) { this.lastLevel = level; this.sound.levelUp() }

    // Velocidade de cruzeiro sobe com a distância (sem teto); acelerar/frear/nitro somam por cima.
    const base = cruiseSpeed(this.distance)
    let targetSpeed = base
    if (this.input.move.y > 0.12) targetSpeed += this.input.move.y * RACE_CONFIG.acceleration
    else if (this.input.move.y < -0.12) targetSpeed = Math.max(10, targetSpeed + this.input.move.y * RACE_CONFIG.brakePower)
    if (this.input.held('sprint')) targetSpeed += 7.5
    if (this.boostTimer > 0) targetSpeed += RACE_CONFIG.boostImpulse
    targetSpeed = Math.max(10, targetSpeed)
    const response = targetSpeed > this.speed ? 2.9 : 5.4
    this.speed += (targetSpeed - this.speed) * Math.min(1, dt * response)

    // Direção com inércia curta (teclado deixa de ser liga/desliga) e sensibilidade ajustável.
    const sensitivity = THREE.MathUtils.clamp(this.input.sensitivity || 1, 0.5, 2)
    const wanted = this.input.move.x
    const rate = Math.abs(wanted) > Math.abs(this.steer) ? 11 : 16
    this.steer += (wanted - this.steer) * Math.min(1, dt * rate)
    this.x = clampSteering(this.x + this.steer * RACE_CONFIG.steerSpeed * sensitivity * steerSpeedFactor(this.speed) * dt)
    this.player.position.x = this.x
    if (Math.abs(this.steer) > 0.82 && this.speed > 26 && this.jumpY <= 0) {
      this.sound.screech()
      if (this.mode === 'playing' && Math.random() < 0.55) {
        for (const side of [-1, 1]) this.effects.smoke(new THREE.Vector3(this.x + side * 0.85, 0.2, RACE_CONFIG.playerZ + 1.3), -Math.sign(this.steer))
      }
    }
    this.playerVisual.rotation.z = THREE.MathUtils.damp(this.playerVisual.rotation.z, -this.steer * 0.075, 7, dt)
    // Peso do carro: aponta o nariz para a curva, agacha na aceleração do nitro e mergulha na freada.
    const braking = this.mode === 'playing' && this.input.move.y < -0.12
    const pitchWanted = this.boostTimer > 0 ? 0.03 : braking ? -0.035 : 0
    this.playerVisual.rotation.y = THREE.MathUtils.damp(this.playerVisual.rotation.y, -this.steer * 0.05, 8, dt)
    this.pitchLoad = THREE.MathUtils.damp(this.pitchLoad, pitchWanted, 6, dt)
    this.playerVisual.rotation.x += this.pitchLoad
    if (this.invulnerable > 0) this.player.visible = Math.floor(this.elapsed * 13) % 2 === 0
    else this.player.visible = true

    const movement = this.speed * dt
    this.distance += movement
    if (this.power === 'cash') this.bonusDistance += movement
    this.world.update(movement, dt)
    this.updateTraffic(movement)
    this.spawnTimer -= dt
    if (this.spawnTimer <= 0) this.spawnTraffic()
    this.updatePickups(movement, dt)
    if (this.input.consume('camera')) this.toggleCamera()
    this.coinStreakTimer = Math.max(0, this.coinStreakTimer - dt)
    if (this.coinStreakTimer <= 0) this.coinStreak = 0
    const gotCoins = this.coinField.update(movement, dt, this.elapsed, { x: this.x, z: RACE_CONFIG.playerZ, altitude: this.altitude }, laneCenter, this.random, RACE_CONFIG.spawnDistance, true)
    if (gotCoins.big > 0) {
      this.coinCount += gotCoins.big
      this.coinCredits += gotCoins.big * BIG_COIN_VALUE * (this.power === 'cash' ? 2 : 1)
      this.sound.bigCoin()
      this.effects.burst(new THREE.Vector3(this.x, 1.4, RACE_CONFIG.playerZ - 0.6), '#ffd23a', 30, 8)
    }
    for (let i = 0; i < gotCoins.small; i += 1) {
      this.coinCount += 1
      this.coinCredits += this.power === 'cash' ? 4 : 2
      this.sound.coin(this.coinStreak)
      this.coinStreak += 1
      this.coinStreakTimer = 0.7
    }
    if (this.engineVoice && this.engineVoice.playbackRate) {
      this.engineVoice.playbackRate.setTargetAtTime(0.84 + Math.min(0.5, this.speed / 120), this.audio.ctx.currentTime, 0.08)
    }
  }

  render(frameSeconds: number): RaceSnapshot {
    const dt = Math.max(0, frameSeconds)
    const follow = 1 - Math.exp(-5.8 * dt)
    this.cameraX += (this.x - this.cameraX) * follow
    const speed01 = this.mode === 'title' ? 0 : THREE.MathUtils.clamp((this.speed - 16) / 75, 0, 1)
    const boosting = this.mode === 'playing' && this.boostTimer > 0
    this.fovBoost = THREE.MathUtils.damp(this.fovBoost, speed01 * 9 + (boosting ? 7 : 0), 4, dt)
    if (Math.abs(this.camera.fov - (56 + this.fovBoost)) > 0.01) {
      this.camera.fov = 56 + this.fovBoost
      this.camera.updateProjectionMatrix()
    }
    if (this.garageView) {
      const w = window.innerWidth
      const h = window.innerHeight
      if (w > 760) this.camera.setViewOffset(w, h, -w * 0.17, 0, w, h)
      else this.camera.clearViewOffset()
      this.camera.fov = 38
      this.camera.updateProjectionMatrix()
      const cx = this.x
      const cz = RACE_CONFIG.playerZ
      const flat = Math.cos(this.garagePitch) * this.garageDist
      this.camera.position.set(cx + Math.sin(this.garageYaw) * flat, 0.75 + Math.sin(this.garagePitch) * this.garageDist, cz + Math.cos(this.garageYaw) * flat)
      this.camera.lookAt(cx, 0.75, cz)
      this.world.animate(dt, 0)
      this.effects.update(dt)
      this.updateCarLights(false)
      this.renderer.setFx(0, 0)
      this.renderer.render(this.world.scene, this.camera)
      return this.snapshot()
    }
    const inCockpit = this.cockpit && this.mode !== 'title'
    this.applyCockpit(inCockpit)
    if (inCockpit) {
      const jitter = this.mode === 'playing' ? speed01 * 0.012 : 0
      const eyeX = this.x * 0.96 - 0.35
      this.camera.position.set(eyeX + (Math.random() - 0.5) * jitter, 1.14 + this.altitude + (Math.random() - 0.5) * jitter + this.hitShake * 0.08, RACE_CONFIG.playerZ - 0.2)
      this.camera.lookAt(eyeX + this.steer * 2.2, 1.05 + this.altitude * 0.5, -40)
      this.camera.fov = 72 + this.fovBoost * 0.7
      this.camera.updateProjectionMatrix()
      if (this.cockpitRig) this.cockpitRig.wheel.rotation.z = -this.steer * 1.4
      this.wheelSpin += this.speed * dt / 0.35
      for (const w of this.playerWheels) w.rotation.x = this.wheelSpin
      this.world.animate(dt, this.speed)
      this.pedestrians.update(this.speed * dt, dt)
      this.effects.update(dt)
      this.updateCarLights(boosting)
      this.sound.update(dt, { speed: this.speed, throttle: THREE.MathUtils.clamp(0.25 + Math.max(0, this.input.move.y) * 0.75, 0, 1), boosting, driving: this.mode === 'playing', level: levelForDistance(this.distance), airborne: this.jumpY > 0 })
      this.renderer.setFx(speed01, this.hitFlash)
      this.renderer.render(this.world.scene, this.camera)
      return this.snapshot()
    }
    const rumble = this.mode === 'playing' ? speed01 * 0.035 : 0
    this.camera.position.set(
      this.cameraX * 0.36 + (Math.random() - 0.5) * rumble,
      5.05 + this.hitShake * 0.3 + (Math.random() - 0.5) * rumble,
      RACE_CONFIG.playerZ + 12.6 + this.hitShake - speed01 * 0.5,
    )
    this.camera.position.y += this.jumpY * 0.4
    this.camera.lookAt(this.cameraX * 0.65, 1.05, -21)
    this.wheelSpin += (this.mode === 'title' ? 0 : this.speed) * dt / 0.35
    for (const w of this.playerWheels) w.rotation.x = this.wheelSpin
    this.world.animate(dt, this.mode === 'title' ? 14 : this.speed)
    this.pedestrians.update((this.mode === 'title' ? 14 : this.speed) * dt, dt)
    this.effects.update(dt)
    this.updateCarLights(boosting)
    this.sound.update(dt, {
      speed: this.speed,
      throttle: this.mode === 'playing' ? THREE.MathUtils.clamp(0.25 + Math.max(0, this.input.move.y) * 0.75, 0, 1) : 0,
      boosting,
      driving: this.mode === 'playing',
      level: levelForDistance(this.distance),
      airborne: this.jumpY > 0,
    })
    this.renderer.setFx(speed01, this.hitFlash)
    this.renderer.render(this.world.scene, this.camera)
    return this.snapshot()
  }

  snapshot(): RaceSnapshot {
    return {
      coins: this.coinCount,
      score: calculateScore(this.distance, this.nearMisses),
      distance: this.distance,
      speedKmh: this.mode === 'title' ? 0 : this.speed * 3.6,
      lives: this.lives,
      nearMisses: this.nearMisses,
      nitro: Math.max(0, 1 - this.boostCooldown / RACE_CONFIG.boostCooldown),
      elapsed: this.elapsed,
      level: levelForDistance(this.distance),
      carsJumped: this.carsJumped,
      hits: this.hits,
      power: this.power ? { label: POWERS[this.power].label, color: POWERS[this.power].color, fraction: powerFraction(this.power, this.powerTimer, this.powerTotal) } : null,
      mode: this.mode,
    }
  }

  dispose(): void {
    this.stopEngine()
    this.input.dispose()
  }

  private createTrafficPool(): void {
    for (let i = 0; i < 18; i += 1) {
      const root = new THREE.Group()
      const model = BRAZILIAN_TRAFFIC_MODELS[i % BRAZILIAN_TRAFFIC_MODELS.length]
      const kind = model.kind
      const paint = TRAFFIC_PAINTS[i % TRAFFIC_PAINTS.length]
      root.add(createBrazilianTrafficVehicle(model.id, paint))
      this.addTrafficGlow(root, model.width, model.length)
      root.rotation.y = 0
      root.position.set(0, 0.02, -100 - i * 9)
      root.visible = false
      this.world.scene.add(root)
      this.traffic.push({ root, kind, lane: 1, active: false, tagged: false, speedFactor: 1, width: model.width, length: model.length, height: 0, jumped: false, slot: i, paint })
    }
  }

  private trafficStage = 0
  private trafficIds: GlbCarId[] = []

  /** O trânsito acompanha a fase do mapa: fases baratas com carros populares, caras com esportivos. */
  private applyTrafficTier(cityId?: string): void {
    const stage = (cityId ? countryOfCity(cityId)?.stage : undefined) ?? 1
    if (stage === this.trafficStage) return
    this.trafficStage = stage
    const ids = trafficCarsForStage(stage)
    void Promise.allSettled(ids.map(id => preloadGlbCar(id, true))).then(() => {
      if (this.trafficStage !== stage) return
      this.trafficIds = ids.filter(id => loadedGlbCar(id, true))
      this.prepareTraffic()
    })
  }

  /** Troca o visual de um carro parado na fila (nunca de um carro em cena). */
  /** Monta os carros realistas do trânsito de uma vez (fora da pista) e já sobe as texturas para a placa de vídeo. */
  private prepareTraffic(): void {
    for (const car of this.traffic) {
      if (car.active) continue
      this.assignTrafficModel(car)
      car.root.traverse(node => {
        const map = node instanceof THREE.Mesh ? (node.material as THREE.MeshStandardMaterial).map : null
        if (map) this.renderer.gl.initTexture(map)
      })
    }
    this.warmUp()
  }

  /** Compila os shaders de tudo que pode surgir na pista (trânsito, turbinas, cabine) antes de aparecer, evitando travadas. */
  private warmUp(): void {
    const hidden: THREE.Object3D[] = []
    const show = (obj: THREE.Object3D | undefined) => {
      if (obj && !obj.visible) { hidden.push(obj); obj.visible = true }
    }
    for (const car of this.traffic) show(car.root)
    show(this.wings)
    show(this.aura)
    for (const proto of this.pickupProtos.values()) show(proto)
    try { this.renderer.gl.compile(this.world.scene, this.camera) } catch { /* sem aquecimento, o jogo segue normal */ }
    for (const obj of hidden) obj.visible = false
  }

  private assignTrafficModel(car: TrafficCar): void {
    if ((car.kind !== 'sedan' && car.kind !== 'suv') || this.trafficIds.length === 0) return
    const carSlots = this.traffic.filter(c => c.kind === 'sedan' || c.kind === 'suv')
    const id = this.trafficIds[carSlots.indexOf(car) % this.trafficIds.length]
    if (car.modelId === id) return
    const base = loadedGlbCar(id, true)
    if (!base) return
    const visual = createGlbCar(id, base, car.paint, { color: '#1a2d3b', opacity: 0.85 }, true).group
    const old = car.root.children[0]
    car.root.remove(old)
    car.root.add(visual)
    car.root.children.unshift(car.root.children.pop() as THREE.Object3D) // o carro continua sendo o primeiro filho
    car.modelId = id
    car.height = 0
    const box = new THREE.Box3().setFromObject(visual)
    car.width = Math.max(1.5, box.max.x - box.min.x)
    car.length = Math.max(3.2, box.max.z - box.min.z)
  }

  /** Oncoming cars carry headlight halos and a wet-road reflection streak. */
  private addTrafficGlow(root: THREE.Group, width: number, length: number): void {
    for (const side of [-1, 1]) {
      const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: '#fff1d0', transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }))
      halo.scale.setScalar(1.35)
      halo.position.set(side * width * 0.31, 0.78, length * 0.5 + 0.12)
      root.add(halo)
    }
    const beam = new THREE.Mesh(
      new THREE.PlaneGeometry(width * 1.7, 15),
      new THREE.MeshBasicMaterial({ color: '#ffe6bd', map: this.streak, transparent: true, opacity: 0.22, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    )
    beam.rotation.x = -Math.PI / 2
    beam.position.set(0, 0.03, length * 0.5 + 7.2)
    root.add(beam)
  }

  /** Player headlight spots, tail/brake halos, nitro flames. */
  private createCarLights(): void {
    for (const side of [-1, 1]) {
      const spot = new THREE.SpotLight('#ffe9c4', 110, 70, 0.42, 0.7, 1.6)
      spot.position.set(side * 0.6, 0.85, RACE_CONFIG.playerZ - 2)
      spot.target.position.set(side * 0.4, 0, RACE_CONFIG.playerZ - 38)
      this.carLights.add(spot, spot.target)
      this.headSpots.push(spot)
      const tail = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: '#ff2a1c', transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }))
      tail.scale.setScalar(1.7)
      tail.position.set(side * 0.72, 0.84, RACE_CONFIG.playerZ + 2.05)
      this.carLights.add(tail)
      this.tailGlows.push(tail)
      const flame = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: '#6cc4ff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }))
      flame.position.set(side * 0.55, 0.34, RACE_CONFIG.playerZ + 2.5)
      this.carLights.add(flame)
      this.nitroFlames.push(flame)
    }
    const beam = new THREE.Mesh(
      new THREE.PlaneGeometry(4.6, 34),
      new THREE.MeshBasicMaterial({ color: '#ffe3b0', map: this.streak, transparent: true, opacity: 0.13, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    )
    beam.rotation.x = -Math.PI / 2
    beam.position.set(0, 0.03, RACE_CONFIG.playerZ - 19)
    this.carLights.add(beam)
    const tailStreak = new THREE.Mesh(
      new THREE.PlaneGeometry(2.6, 9),
      new THREE.MeshBasicMaterial({ color: '#ff3b2a', map: this.streak, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }),
    )
    tailStreak.rotation.set(-Math.PI / 2, 0, Math.PI)
    tailStreak.position.set(0, 0.03, RACE_CONFIG.playerZ + 6.4)
    this.carLights.add(tailStreak)
    const fill = new THREE.DirectionalLight('#bcd0ff', 1.1)
    fill.position.set(5, 9, RACE_CONFIG.playerZ + 22)
    fill.target.position.set(0, 0.6, RACE_CONFIG.playerZ)
    this.carLights.add(fill, fill.target)
    this.world.scene.add(this.carLights)
    this.world.scene.add(this.powerFx.group)
  }

  private updateCarLights(boosting: boolean): void {
    this.carLights.position.x = this.x
    this.carLights.position.y = this.jumpY
    const braking = this.mode === 'playing' && this.input.move.y < -0.12
    for (const tail of this.tailGlows) {
      tail.scale.setScalar(braking ? 3.2 : 1.7)
      tail.material.opacity = braking ? 1 : 0.8
    }
    for (const flame of this.nitroFlames) {
      const flicker = 0.75 + Math.random() * 0.25
      flame.material.opacity = boosting ? flicker : 0
      flame.scale.setScalar(boosting ? 2.6 * flicker : 0.1)
    }
  }

  private spawnTraffic(): void {
    const activeCount = this.traffic.filter(car => car.active).length
    const difficulty = trafficDifficultyByDistance(this.distance)
    this.spawnTimer = Math.max((difficulty.interval * (this.power === 'clear' ? 4 : 1) / this.trafficBoost) * (0.9 + this.random() * 0.2), activeCount > 5 ? 0.58 : 0)

    // Later in the run, occasional two-car waves leave one readable escape lane.
    const wanted = trafficWaveSizeByDistance(this.distance, this.random())
    const spawnZ = -RACE_CONFIG.spawnDistance - this.random() * 18
    // Fisher-Yates keeps lane selection unbiased and reproducible with the seeded RNG.
    const candidates = [0, 1, 2]
    for (let index = candidates.length - 1; index > 0; index -= 1) {
      const swapIndex = Math.floor(this.random() * (index + 1))
      ;[candidates[index], candidates[swapIndex]] = [candidates[swapIndex], candidates[index]]
    }
    const clearLanes = candidates.filter(lane => {
      const positions = this.traffic
        .filter(car => car.active && car.lane === lane)
        .map(car => car.root.position.z)
      return hasTrafficSpawnGap(positions, spawnZ, 26)
    })
    // Never add a pair if another vehicle already occupies the would-be escape lane.
    const safeWaveSize = wanted === 2 && clearLanes.length === 3 ? 2 : 1
    const lanes = clearLanes.slice(0, safeWaveSize)
    const availableCars = this.traffic.filter(car => !car.active).slice(0, lanes.length)

    lanes.forEach((lane, index) => {
      const car = availableCars[index]
      if (!car) return
      car.lane = lane
      car.tagged = false
      car.jumped = false
      car.speedFactor = trafficSpeedFactor(difficulty.speedFactor, car.kind, this.random())
      this.assignTrafficModel(car)
      // A paired wave arrives abreast: the third lane is always open for a clean dodge.
      car.root.position.set(laneCenter(lane), 0.02, spawnZ + (index ? -1.2 : 0))
      car.root.visible = true
      car.active = true
    })
  }

  private updateTraffic(movement: number): void {
    for (const car of this.traffic) {
      if (!car.active) continue
      car.root.position.z += movement * car.speedFactor
      const trafficX = laneCenter(car.lane)
      const hitX = Math.abs(this.x - trafficX) < (car.width + 1.12) * 0.5
      const hitZ = Math.abs(RACE_CONFIG.playerZ - car.root.position.z) < (car.length + 3.15) * 0.5
      if (car.height === 0) car.height = Math.max(1.2, new THREE.Box3().setFromObject(car.root).max.y)
      const clearsCar = this.altitude > car.height * 0.82
      if (hitX && hitZ && clearsCar && this.power === null && this.flyY < 0.3) car.jumped = true
      if (this.invulnerable <= 0 && this.power !== 'ghost' && hitX && hitZ && !clearsCar) {
        car.active = false
        car.root.visible = false
        this.lives = Math.max(0, this.lives - 1)
        this.hits += 1
        this.invulnerable = 1.35
        this.hitShake = 1
        this.hitFlash = 1
        this.effects.burst(new THREE.Vector3(this.x, 0.8, RACE_CONFIG.playerZ - 1.4), '#ffb24a', 34, 9)
        this.effects.burst(new THREE.Vector3(this.x, 0.5, RACE_CONFIG.playerZ - 1.4), '#ffe9b0', 14, 5)
        if (this.crashBuffer) {
          try { this.audio.playBuffer(this.crashBuffer, 'sfx') } catch { this.audio.play('hurt') }
        } else this.audio.play('hurt')
        this.sound.crash()
        if (this.lives <= 0) this.finish()
        continue
      }
      if (!car.tagged && car.root.position.z > RACE_CONFIG.playerZ + 3.2) {
        car.tagged = true
        const pan = THREE.MathUtils.clamp((trafficX - this.x) / 5, -1, 1)
        if (car.jumped) { this.nearMisses += 2; if (this.power === 'cash') this.bonusNearMisses += 2; this.carsJumped += 1; this.sound.passBy(pan) }
        else if (Math.abs(this.x - trafficX) >= (car.width + 1.12) * 0.5 && Math.abs(this.x - trafficX) < 4.15) { this.nearMisses += 1; if (this.power === 'cash') this.bonusNearMisses += 1; this.sound.passBy(pan) }
      }
      if (car.root.position.z > RACE_CONFIG.playerZ + 15) {
        car.active = false
        car.root.visible = false
      }
    }
  }

  /** Alterna entre a câmera de trás e a visão de dentro do carro (tecla V). */
  toggleCamera(): void {
    this.cockpit = !this.cockpit
  }

  get insideView(): boolean {
    return this.cockpit
  }

  private applyCockpit(on: boolean): void {
    if (!this.cockpitRig) {
      this.cockpitRig = createCockpit()
      this.cockpitRig.group.visible = false
      this.camera.add(this.cockpitRig.group)
      this.world.scene.add(this.camera)
    }
    this.cockpitRig.group.visible = on
    this.playerVisual.visible = !on
  }

  /** Aura colorida, asas e orbes (protótipos reaproveitados a cada sorteio). */
  private createPowerVisuals(): void {
    const aura = new THREE.Mesh(
      new THREE.SphereGeometry(1, 20, 14),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false }),
    )
    aura.scale.set(1.5, 0.95, 2.9)
    aura.position.set(0, 0.8, 0)
    aura.visible = false
    this.aura = aura
    this.player.add(aura)
    // Turbinas a jato modernas nos dois lados (a frente do carro é +Z no espaço local).
    const accent = new THREE.MeshBasicMaterial({ color: POWERS.wings.color, toneMapped: false, fog: false })
    const metal = new THREE.MeshStandardMaterial({ color: '#b9c2cc', metalness: 0.85, roughness: 0.28, emissive: '#101820', emissiveIntensity: 0.6 })
    const dark = new THREE.MeshStandardMaterial({ color: '#0b0e12', metalness: 0.5, roughness: 0.5 })
    const glowMat = new THREE.SpriteMaterial({ map: this.glow, color: '#6cb8ff', transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })
    for (const side of [-1, 1]) {
      const pod = new THREE.Group()
      pod.position.set(side * 1.5, 0.78, 0.15)
      pod.scale.setScalar(1.25)
      const body = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.24, 1.7, 22).rotateX(Math.PI / 2), metal)
      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.31, 0.05, 8, 24), accent)
      lip.position.z = 0.86
      const mouth = new THREE.Mesh(new THREE.CircleGeometry(0.27, 22), dark)
      mouth.position.z = 0.87
      const fan = new THREE.Group()
      fan.name = 'fan'
      for (let k = 0; k < 9; k += 1) {
        const blade = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.045, 0.02), metal)
        blade.rotation.z = (k / 9) * Math.PI
        fan.add(blade)
      }
      fan.position.z = 0.84
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.305, 0.305, 0.08, 22, 1, true).rotateX(Math.PI / 2), accent)
      band.position.z = 0.15
      const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.17, 0.3, 18).rotateX(Math.PI / 2), dark)
      nozzle.position.z = -0.95
      // chama em camadas: núcleo branco, corpo azul-ciano e envelope azul, mais discos de choque e faíscas
      const flame = new THREE.Group()
      flame.name = 'flame'
      flame.position.z = -1.0
      const layers: Array<[number, number, number, string, number]> = [[0.27, 3.0, 0.3, '#2f7bff', 0.35], [0.19, 2.2, 0.2, '#58c8ff', 0.6], [0.1, 1.4, 0.1, '#ffffff', 0.95]]
      for (const [r, len, , color, opacity] of layers) {
        const cone = new THREE.Mesh(
          new THREE.ConeGeometry(r, len, 16, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -len / 2),
          new THREE.MeshBasicMaterial({ color, transparent: true, opacity, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false, side: THREE.DoubleSide }),
        )
        cone.name = 'layer'
        cone.userData.len = len
        flame.add(cone)
      }
      for (let k = 0; k < 4; k += 1) {
        const diamond = new THREE.Mesh(new THREE.OctahedronGeometry(0.12, 0).scale(1, 1, 1.9), new THREE.MeshBasicMaterial({ color: '#d8f2ff', transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false, fog: false }))
        diamond.name = 'diamond'
        diamond.userData.k = k
        diamond.position.z = -0.45 - k * 0.5
        flame.add(diamond)
      }
      for (let k = 0; k < 7; k += 1) {
        const spark = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.glow, color: k % 2 ? '#ffd9a0' : '#9fe0ff', transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }))
        spark.name = 'spark'
        spark.userData.k = k
        flame.add(spark)
      }
      const glow = new THREE.Sprite(glowMat)
      glow.name = 'flameGlow'
      glow.position.z = -1.1
      glow.scale.set(1.3, 1.3, 1)
      const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.07, 0.5), dark)
      pylon.position.set(-side * 0.46, -0.03, 0)
      pod.add(body, lip, mouth, fan, band, nozzle, flame, glow, pylon)
      this.wings.add(pod)
    }
    this.wings.visible = false
    this.player.add(this.wings)
    for (const id of POWER_IDS) {
      const color = POWERS[id].color
      const group = new THREE.Group()
      const core = new THREE.Mesh(
        id === 'clear' ? new THREE.SphereGeometry(0.42, 18, 12) : id === 'wings' ? new THREE.ConeGeometry(0.45, 0.9, 4) : id === 'turbo' ? new THREE.OctahedronGeometry(0.5, 0) : id === 'cash' ? new THREE.CylinderGeometry(0.42, 0.42, 0.14, 20) : new THREE.IcosahedronGeometry(0.45, 0),
        new THREE.MeshBasicMaterial({ color, toneMapped: false, fog: false }),
      )
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.78, 0.055, 8, 28), new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, toneMapped: false, fog: false }))
      const glow = new THREE.Mesh(new THREE.SphereGeometry(1.05, 14, 10), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, fog: false }))
      group.add(core, ring, glow)
      this.pickupProtos.set(id, group)
    }
  }

  private updatePowerVisuals(dt: number): void {
    const on = this.power !== null && this.mode === 'playing'
    this.aura.visible = on && !this.cockpit
    this.wings.visible = this.power === 'wings' && !this.cockpit
    if (on && this.power) {
      ;(this.aura.material as THREE.MeshBasicMaterial).color.set(POWERS[this.power].color)
      ;(this.aura.material as THREE.MeshBasicMaterial).opacity = 0.16 + Math.sin(this.elapsed * 8) * 0.06 + (this.power === 'ghost' ? 0.08 : 0)
      const left = this.powerTimer < 1.6 && Math.floor(this.elapsed * 8) % 2 === 0
      if (left) this.aura.visible = false // pisca no final para avisar que acaba
    }
    if (this.power === 'wings') {
      const boostLen = 1 + Math.min(0.5, Math.max(0, this.speed - 25) / 60) + (this.boostTimer > 0 ? 0.35 : 0)
      for (const pod of this.wings.children) {
        pod.getObjectByName('fan')?.rotateZ(dt * 40)
        const flame = pod.getObjectByName('flame')
        if (flame) {
          const flick = 0.88 + Math.sin(this.elapsed * 41 + pod.position.x) * 0.1 + Math.sin(this.elapsed * 27) * 0.07
          for (const child of flame.children) {
            if (child.name === 'layer') child.scale.set(flick, flick, boostLen * (0.9 + flick * 0.12))
            else if (child.name === 'diamond') {
              const k = child.userData.k as number
              child.position.z = -(0.4 + k * 0.52) * boostLen
              child.scale.setScalar(Math.max(0.2, (1 - k * 0.22) * (0.7 + Math.sin(this.elapsed * 55 + k * 1.7) * 0.3)))
            } else if (child.name === 'spark') {
              const k = child.userData.k as number
              const life = (this.elapsed * 2.4 + k * 0.143) % 1
              child.position.set(Math.sin(k * 12.9 + life * 5) * 0.12 * life, Math.cos(k * 7.1) * 0.12 * life, -0.3 - life * 3.4 * boostLen)
              child.scale.setScalar(0.28 * (1 - life) + 0.04)
              ;(child as THREE.Sprite).material.opacity = 0.9 * (1 - life)
            }
          }
        }
        pod.getObjectByName('flameGlow')?.scale.setScalar(1.0 + (0.88 + Math.sin(this.elapsed * 41) * 0.1) * 0.4)
      }
    }
    this.powerFx.update(dt, this.elapsed, on ? this.power : null, this.x, this.altitude, RACE_CONFIG.playerZ, this.speed, this.playerVisual)
  }

  /** Distância e quase-batidas feitas com "Créditos em dobro" ativo (pagas uma segunda vez). */
  get bonus(): { distance: number; nearMisses: number; coinCredits: number } {
    return { distance: this.bonusDistance, nearMisses: this.bonusNearMisses, coinCredits: this.coinCredits }
  }

  /** Som de comemoração (contrato entregue). */
  cheer(): void {
    this.sound.levelUp()
  }

  /** Evolução dos poderes comprada pelo jogador (vale a partir do próximo orbe). */
  setPowerLevels(levels: PowerLevels): void {
    this.powerLevels = { ...levels }
  }

  private grantPower(id: PowerId): void {
    this.power = id
    this.powerTotal = powerDuration(id, this.powerLevels[id])
    this.powerTimer = this.powerTotal
    this.sound.power()
    this.effects.burst(new THREE.Vector3(this.x, 1.1, RACE_CONFIG.playerZ - 0.6), POWERS[id].color, 26, 7)
    this.powerFx.trigger(id, this.x, this.altitude, RACE_CONFIG.playerZ)
    if (id === 'clear') {
      let n = 0
      for (const car of this.traffic) {
        if (!car.active || car.root.position.z > RACE_CONFIG.playerZ - 18) continue
        if ((n++ % 3) / 3 >= CLEAR_REMOVES) continue
        this.effects.burst(new THREE.Vector3(car.root.position.x, 0.9, car.root.position.z), POWERS.clear.color, 8, 4)
        car.active = false
        car.root.visible = false
      }
    }
  }

  private endPower(): void {
    if (this.power === 'wings' || this.power === 'ghost' || this.power === 'turbo') this.invulnerable = Math.max(this.invulnerable, 1.1)
    if (this.power === 'turbo') this.boostCooldown = RACE_CONFIG.boostCooldown * 0.6
    this.power = null
    this.sound.powerEnd()
  }

  private clearPowers(): void {
    this.power = null
    this.powerFx.update(0, this.elapsed, null, this.x, 0, RACE_CONFIG.playerZ, 0, this.playerVisual)
    this.powerTimer = 0
    this.flyY = 0
    this.altitude = 0
    this.pickupGap = FIRST_PICKUP_DISTANCE
    for (const pickup of this.pickups) this.world.scene.remove(pickup.mesh)
    this.pickups.length = 0
    if (this.aura) { this.aura.visible = false; this.wings.visible = false }
  }

  private updatePickups(movement: number, dt: number): void {
    this.pickupGap -= movement
    if (this.pickupGap <= 0) {
      this.pickupGap = nextPickupGap(this.random())
      const id = pickPower(this.random())
      const proto = this.pickupProtos.get(id)
      if (proto) {
        const mesh = proto.clone(true)
        mesh.position.set(laneCenter(Math.floor(this.random() * 3)), 1.15, -RACE_CONFIG.spawnDistance)
        this.world.scene.add(mesh)
        this.pickups.push({ mesh, id })
      }
    }
    for (let i = this.pickups.length - 1; i >= 0; i--) {
      const { mesh, id } = this.pickups[i]
      mesh.position.z += movement
      mesh.rotation.y += dt * 2.4
      mesh.position.y = 1.15 + Math.sin(this.elapsed * 3 + i) * 0.14
      const taken = Math.abs(mesh.position.z - RACE_CONFIG.playerZ) < 1.9 && Math.abs(mesh.position.x - this.x) < 1.7
      if (taken) this.grantPower(id)
      if (taken || mesh.position.z > RACE_CONFIG.playerZ + 8) {
        this.world.scene.remove(mesh)
        this.pickups.splice(i, 1)
      }
    }
  }

  private finish(): void {
    if (this.mode !== 'playing') return
    this.mode = 'ended'
    this.stopEngine()
    this.audio.play('lose')
    this.result = {
      score: calculateScore(this.distance, this.nearMisses),
      distance: this.distance,
      nearMisses: this.nearMisses,
      carsJumped: this.carsJumped,
      hits: this.hits,
      city: this.scenarioId,
      seconds: this.elapsed,
      unranked: tuning.unranked,
    }
  }

  private stopEngine(): void {
    if (!this.engineVoice) return
    try { this.engineVoice.stop() } catch { /* already ended */ }
    this.engineVoice = undefined
  }
}

function seeded(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0
    return state / 4294967296
  }
}
