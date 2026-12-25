import * as T from "three"

// Atlas bounds, spine height and body radii in a 500 × 333 design space.
// Fins extend beyond the elliptical trunk and flatten toward their tips.
const species = [
  [5, 21, 243, 157, 90, 146, 94, 42],
  [250, 9, 496, 165, 96, 380, 87, 54],
  [3, 180, 241, 315, 247, 145, 95, 47],
  [241, 184, 498, 318, 248, 395, 98, 34],
]

export function tropicalFish(id: number, atlas: T.Texture) {
  const [left, top, right, bottom, axis, center, rx, ry] = species[id % 4]
  const geometry = new T.BufferGeometry()
  const positions = []
  const uvs = []
  const indices = []
  const columns = 64
  const sides = 40
  const unit = 1.08 / (right - left)
  for (let i = 0; i <= columns; i++) {
    const x = T.MathUtils.lerp(left, right, i / columns)
    const section = Math.max(0, 1 - ((x - center) / rx) ** 2)
    for (let j = 0; j < sides; j++) {
      const angle = (j * 2 * Math.PI) / sides
      const height = Math.sin(angle)
      const y = axis + height * (height > 0 ? bottom - axis : axis - top)
      const thickness = Math.max(0, section - ((y - axis) / ry) ** 2)
      const z = Math.sign(Math.cos(angle)) * 0.105 * thickness ** 0.65
      positions.push((x - center) * unit, (axis - y) * unit, z)
      uvs.push(x / 500, 1 - y / 333)
      if (i < columns) {
        const a = i * sides + j
        const b = i * sides + ((j + 1) % sides)
        indices.push(a, b, a + sides, b, b + sides, a + sides)
      }
    }
  }
  geometry.setIndex(indices)
  geometry.setAttribute("position", new T.Float32BufferAttribute(positions, 3))
  geometry.setAttribute("uv", new T.Float32BufferAttribute(uvs, 2))
  geometry.computeVertexNormals()
  const material = new T.MeshPhongMaterial({
    map: atlas,
    specular: 0x344c55,
    shininess: 36,
  })
  const phase = { value: 0 }
  material.onBeforeCompile = (shader) => {
    shader.uniforms.phase = phase
    shader.vertexShader =
      "varying float trunk; uniform float phase;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
      trunk = abs(position.z);
      float tail = smoothstep(0.0,0.68,-position.x);
      transformed.z += 0.20 * tail * sin(phase + position.x * 6.);
      transformed.x += 0.052 * tail * pow(abs(cos(phase + position.x * 6.)),2.);`
      )
    // The atlas has a neutral white backing. Feather the translucent fin edges.
    shader.fragmentShader =
      "varying float trunk;\n" +
      shader.fragmentShader.replace(
        "#include <map_fragment>",
        `#include <map_fragment>
      float white = min(diffuseColor.r,min(diffuseColor.g,diffuseColor.b));
      float edge = smoothstep(.0,.025,trunk);
      if(white > mix(.48,.96,edge)) discard;
      diffuseColor.rgb *= 1.0 - (1.-edge)*.6*smoothstep(.15,.48,white);`
      )
  }
  return { fish: new T.Mesh(geometry, material), phase }
}
