import * as T from "three"

export function ocean(scene: T.Scene, reef: T.Texture<HTMLImageElement>) {
  const time = { value: 0 }
  const offset = { value: new T.Vector2() }
  const span = { value: new T.Vector2() }
  const water = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      uniforms: { time, reef: { value: reef }, offset, span },
      depthWrite: false,
      vertexShader: `varying vec2 v;
      void main(){v=uv;gl_Position=vec4(position.xy,1.,1.);}`,
      fragmentShader: `varying vec2 v;
      uniform float time;
      uniform sampler2D reef;
      uniform vec2 offset,span;
      void main(){
        vec2 p = (v-.5)*span+.5+offset;
        vec3 col = texture2D(reef,p).rgb;
        float ray = (p.x-.30)/(1.5-p.y);
        float s = time*.56;
        float light = sin(57.*ray+s)+sin(93.*ray-s)+sin(147.*ray+1.6*s);
        // Moving surface highlights and refracted light on the coral shelf.
        vec2 q = p*vec2(86.,57.);
        float swell = sin(q.x+sin(q.y+time)+s)+sin(q.y+2.*sin(q.x*.6-s)-time*.7);
        float caustic = pow(max(0.,1.-abs(swell)),4.);
        float shelf = max(abs(p.x-.5)*1.7,1.-smoothstep(.05,.32,p.y));
        col *= 1.+.075*light+.52*caustic*shelf;
        float surface = smoothstep(.76,.99,p.y);
        float ripple = sin(152.*p.y+sin(36.*p.x+time)+1.9*time)+sin(110.*p.x+sin(76.*p.y-time));
        col += vec3(.12,.24,.31)*surface*pow(max(0.,1.-abs(ripple)),3.);
        col += vec3(.12,.24,.28)*caustic*smoothstep(.8,.98,p.y);
        col += vec3(.018,.052,.063)*pow(.5+light/6.,3.)*p.y;
        gl_FragColor=vec4(col,1.);
        #include <colorspace_fragment>
      }`,
    })
  )
  water.frustumCulled = false
  water.renderOrder = -10
  scene.add(water)
  scene.fog = new T.FogExp2(0x076b91, 0.066)
  scene.add(new T.HemisphereLight(0xdbffff, 0x75a9cc, 2.15))
  const sun = new T.DirectionalLight(0xfff5ce, 2.1)
  sun.position.set(-4, 8, 3)
  scene.add(sun)
  const dummy = new T.Object3D()
  const random = Math.random
  const specks = new T.BufferGeometry()
  const points = Float32Array.from(
    { length: 1800 },
    (_, i) => (random() - 0.5) * [22, 10, 15][i % 3]
  )
  specks.setAttribute("position", new T.BufferAttribute(points, 3))
  const plankton = new T.Points(
    specks,
    new T.PointsMaterial({
      size: 0.017,
      transparent: true,
      opacity: 0.47,
      color: 0xb0f8ff,
      depthWrite: false,
    })
  )
  plankton.position.z = -5
  scene.add(plankton)
  // A pair of bubble streams rising at different depths beside the hull.
  const bubbles = new T.Points(
    new T.BufferGeometry(),
    new T.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { time },
      vertexShader: `uniform float time;
    void main(){
      float age = fract(position.y + time * (.094+.04*position.z));
      float x = position.x + .11*sin(age*13.+position.z*8.) + .04*sin(age*31.);
      vec4 eye = modelViewMatrix*vec4(x,age*10.-5.,-position.z*3.,1.);
      gl_Position=projectionMatrix*eye;
      gl_PointSize = (19.+35.*position.z)*(1.+age)/(-eye.z);
    }`,
      fragmentShader: `void main(){
      vec2 p=gl_PointCoord*2.-1.;
      float r=length(p);
      float rim=smoothstep(.58,.9,r)*(1.-smoothstep(.9,1.,r));
      float glint=1.-smoothstep(.04,.33,length(p+vec2(.32,.50)));
      gl_FragColor=vec4(.75,.96,1.,.36*rim+.68*glint);
    }`,
    })
  )
  const seeds = []
  for (let i = 0; i < 42; i++) {
    seeds.push((i % 2 ? 1 : -1) * (3.25 + random() * 0.45), random(), random())
  }
  bubbles.geometry.setAttribute(
    "position",
    new T.Float32BufferAttribute(seeds, 3)
  )
  scene.add(bubbles)
  // Distant shoal behind the playable fish, drawn in one instanced pass.
  const shape = new T.Shape()
  shape.moveTo(-1, 0.36)
  for (const [x, y] of [
    [-0.52, 0.1],
    [0, 0.32],
    [0.64, 0.21],
    [1, -0.04],
    [0.25, -0.3],
    [-0.52, -0.09],
    [-1, -0.36],
    [-0.86, 0],
  ]) {
    shape.lineTo(x, y)
  }
  const shoal = new T.InstancedMesh(
    new T.ShapeGeometry(shape),
    new T.MeshBasicMaterial({ color: 0x073f50, side: T.DoubleSide }),
    62
  )
  shoal.material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time
    shader.vertexShader =
      "uniform float time;\n" +
      shader.vertexShader.replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
    float beat = time * 2. + float(gl_InstanceID);
    transformed.y += sin(beat)*.42;
    transformed.x += .65*cos(beat*.6);
    transformed.z += .46*max(0.,-position.x)*sin(beat*5.);`
      )
  }
  for (let i = 0; i < shoal.count; i++) {
    const size = 0.07 + random() * 0.14
    const x = random() * 8 - 4
    dummy.position.set(x, random() * 1.8 + 0.35 * Math.sin(x), -random() * 3)
    dummy.rotation.set(0, random() * 0.45, random() * 0.32 - 0.16)
    dummy.scale.setScalar(size)
    dummy.updateMatrix()
    shoal.setMatrixAt(i, dummy.matrix)
  }
  scene.add(shoal)
  // Tapered seagrass ribbons anchored in two patches below the side panes.
  const blade = new T.PlaneGeometry(1, 1, 2, 14)
  const vertices = blade.attributes.position
  for (let i = 0; i < vertices.count; i++) {
    const t = vertices.getY(i) + 0.5
    const x = vertices.getX(i)
    vertices.setXYZ(i, x * (1 - t * t), t, Math.abs(x) * 0.14)
  }
  blade.computeVertexNormals()
  const grass = new T.InstancedMesh(
    blade,
    new T.MeshLambertMaterial({ side: T.DoubleSide }),
    112
  )
  grass.material.onBeforeCompile = (shader) => {
    shader.uniforms.time = time
    shader.vertexShader =
      "uniform float time;\n" +
      shader.vertexShader.replace(
        "#include <project_vertex>",
        `
      vec4 stem = instanceMatrix * vec4(transformed,1.);
      float sway = sin(time*1.2 + stem.x*2.1 + stem.z);
      stem.x += position.y*position.y*(.22*sway+.065*sin(time*2.+position.y*6.+stem.x));
      vec4 mvPosition = modelViewMatrix * stem;
      gl_Position = projectionMatrix * mvPosition;`
      )
  }
  for (let i = 0; i < grass.count; i++) {
    dummy.position.set(
      (i % 2 ? 1 : -1) * (3.55 + random() * 1.7),
      -3.12,
      -1.5 - random() * 1.4
    )
    dummy.rotation.set(0, random(), random() * 0.78 - 0.39)
    dummy.scale.set(0.035 + random() * 0.065, 0.52 + random() * 1.05, 0.1)
    dummy.updateMatrix()
    grass.setMatrixAt(i, dummy.matrix)
    grass.setColorAt(
      i,
      new T.Color().setHSL(0.33 + random() * 0.12, 0.6, 0.11 + random() * 0.17)
    )
  }
  scene.add(grass)
  return (seconds: number, camera: T.PerspectiveCamera, aspect: number) => {
    const ratio = (aspect * reef.image.height) / reef.image.width
    const zoom = 0.82 + 0.075 * Math.tanh(camera.position.z - 5)
    span.value.set(Math.min(1, ratio) * zoom, Math.min(1, 1 / ratio) * zoom)
    // Reserve enough overscan for the far reef to follow the viewing direction.
    offset.value.set(
      (0.5 - span.value.x * 0.5) *
        Math.tanh(-camera.position.x * 0.48 - camera.rotation.y * 3.5),
      (0.5 - span.value.y * 0.5) *
        Math.tanh(-camera.position.y * 0.52 + camera.rotation.x * 4.5)
    )
    shoal.position.set(
      ((seconds * 0.43 + 10) % 40) - 20,
      1.7 + 0.32 * Math.sin(seconds * 0.58),
      -9
    )

    time.value = seconds
    const swell =
      0.65 * Math.sin(seconds * 1.2) + 0.35 * Math.sin(seconds * 2.1)
    sun.intensity = 2.1 + 0.56 * swell
    sun.position.x = -4 + 1.4 * swell
    plankton.position.y = Math.sin(seconds * 0.18) * 0.7
    plankton.position.x = Math.cos(seconds * 0.13) * 0.65
    return swell
  }
}
