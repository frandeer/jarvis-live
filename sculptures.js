import * as THREE from 'three';

// Each strand lives on a torus; the shader bends the surface without rebuilding it per frame.
export function createSilk(uniforms) {
  const rows = 120, columns = 384;
  const uv = new Float32Array(rows * columns * 3);
  const pairs = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < columns; col++) {
      const i = row * columns + col;
      uv[i * 3] = col / columns;
      uv[i * 3 + 1] = row / rows;
      pairs.push(i, row * columns + (col + 1) % columns);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(uv, 3));
  geometry.setIndex(pairs);
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 4.4);
  return new THREE.LineSegments(geometry, new THREE.ShaderMaterial({
    uniforms, transparent:true, blending:THREE.AdditiveBlending, depthWrite:false,
    vertexShader:`
      uniform float time, energy;
      varying vec4 ink;
      void main() {
        float t = time * .32;
        float u = position.x * 6.2831853;
        float v = position.y * 6.2831853;
        float twist = 3.0*u + t + .5*sin(u - t);
        float crest = cos(v + twist);
        float tube = .47 + .18*sin(3.0*u - t) + .24 * energy;
        float radius = 2.65 + tube*crest + .22*sin(4.0*u + t + v) + .12*cos(2.0*u - t);
        radius += energy * .18 * sin(10.0*u + 4.0*t - v);
        vec3 p = vec3(radius*cos(u), radius*sin(u), .9*sin(twist + v));
        p.xy += .28 * vec2(cos(v + u + t),sin(v - u - t));
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0);
        float front = .5 + .5 * p.z;
        float light = pow(.5+.5*sin(u*2.0+1.0-t+v), 3.0);
        vec3 hue = mix(vec3(.26,.22,.65), vec3(.40,.79,.98), .5+.5*sin(2.0*u+.5*t));
        hue = mix(hue, vec3(.86,.9,1.0), light);
        ink = vec4(hue,(.018+.055*front+.09*light) * (1.0+energy));
      }`,
    fragmentShader:`varying vec4 ink; void main() { gl_FragColor = ink; }`,
  }));
}
