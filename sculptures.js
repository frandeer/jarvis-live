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

// A suspended cut crystal. Separate faces, facets, gold ribs and etched slices.
export function createCrystal() {
  const group = new THREE.Group();
  const outer = new THREE.OctahedronGeometry(1);
  const shell = new THREE.Mesh(outer, new THREE.MeshBasicMaterial({
    color:0xe46014, transparent:true, opacity:.37, depthWrite:false, blending:THREE.AdditiveBlending,
  }));
  const edges = new THREE.LineSegments(new THREE.EdgesGeometry(outer), new THREE.LineBasicMaterial({ color:0xffe7bd }));
  group.add(shell,edges);
  const facets = [], ribs = [];
  const corners = [[1,0],[0,1],[-1,0],[0,-1],[1,0]];
  for (const sign of [1,-1]) {
    for (let j = 0; j < 4; j++) {
      const [x,z] = corners[j], [a,b] = corners[j+1];
      for (let i = 1; i < 40; i++) {
        const q = i / 40, y = sign*(1-q);
        facets.push(x*q,y,z*q,a*q,y,b*q);
        if (i % 5 === 0) ribs.push(x*q+a*(1-q),0,z*q+b*(1-q), 0,sign,0);
      }
    }
  }
  const add = (vertices, color, opacity) => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices,3));
    group.add(new THREE.LineSegments(geometry,new THREE.LineBasicMaterial({
      color,opacity,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    })));
  };
  add(facets,0xff8721,.29);
  add(ribs,0xffb961,.19);
  const inner = new THREE.Mesh(outer, new THREE.MeshBasicMaterial({color:0xff9728,transparent:true,opacity:.65,depthWrite:false}));
  inner.scale.setScalar(.44);
  group.add(inner);
  for (const scale of [.54,.68,.81]) {
    const wire = edges.clone();
    wire.scale.setScalar(scale);
    group.add(wire);
  }
  return group;
}
