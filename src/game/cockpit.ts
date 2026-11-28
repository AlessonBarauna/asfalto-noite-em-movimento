import * as THREE from 'three'

/** Painel, volante, colunas e retrovisor presos à câmera para a visão do motorista. */
export function createCockpit(): { group: THREE.Group; wheel: THREE.Group } {
  const group = new THREE.Group()
  const dark = new THREE.MeshBasicMaterial({ color: '#0b0c0f' })
  const mid = new THREE.MeshBasicMaterial({ color: '#15171c' })
  const led = new THREE.MeshBasicMaterial({ color: '#58f0b8', toneMapped: false })
  const amber = new THREE.MeshBasicMaterial({ color: '#ff9a3c', toneMapped: false })
  const add = (mesh: THREE.Object3D, x: number, y: number, z: number, rx = 0, rz = 0): THREE.Object3D => {
    mesh.position.set(x, y, z)
    mesh.rotation.x = rx
    mesh.rotation.z = rz
    group.add(mesh)
    return mesh
  }
  // painel e capô visível
  add(new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.5, 1.0), dark), 0.35, -0.9, -1.1, -0.1)
  add(new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.06, 0.5), mid), 0.35, -0.64, -1.3, -0.1)
  // colunas A e teto
  add(new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.7, 0.1), dark), -1.15, 0.2, -1.1, 0, -0.5)
  add(new THREE.Mesh(new THREE.BoxGeometry(0.07, 1.7, 0.1), dark), 1.85, 0.2, -1.1, 0, 0.5)
  add(new THREE.Mesh(new THREE.BoxGeometry(4, 0.14, 0.9), dark), 0.35, 1.0, -0.9)
  // retrovisor
  add(new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.09, 0.05), mid), 0.35, 0.66, -0.95)
  // luzes do painel
  add(new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.06), led), -0.02, -0.6, -1.0, -0.5)
  add(new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.02, 0.05), amber), 0.3, -0.6, -1.0, -0.5)
  // volante
  const wheel = new THREE.Group()
  wheel.add(new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.026, 8, 28), mid))
  const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.03, 0.03), mid)
  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 14).rotateX(Math.PI / 2), mid)
  wheel.add(spoke, hub)
  wheel.position.set(0, -0.45, -0.8)
  wheel.rotation.x = -1.05
  const holder = new THREE.Group()
  holder.position.set(0, 0, 0)
  holder.add(wheel)
  group.add(holder)
  return { group, wheel }
}
