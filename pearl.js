import * as THREE from 'three';

// Sweep a rounded strand around a closed trefoil. The fixed topology lets the
// vertex shader flex the knot without rebuilding the mesh on audio frames.
class Strand extends THREE.Curve {
  getPoint(t, out = new THREE.Vector3()) {
    const turn = Math.PI * 2 * t;
    const radius = 1.82 + .9 * Math.cos(3 * turn);
    const a = 2 * turn + 1.28;
    return out.set(radius * Math.cos(a), radius * Math.sin(a) + .23, .93 * Math.sin(3 * turn));
  }
}
export function createPearl(uniforms) {
  const curve = new Strand();
  curve.arcLengthDivisions = 1700;
  const mesh = new THREE.TubeGeometry(curve, 360, .805, 80, true);
  const material = new THREE.ShaderMaterial({
    uniforms,
    vertexShader:`
      varying vec3 vNormal, p;
      varying vec2 coord;
      uniform float energy, time;
      void main(){
        coord = uv;
        float twist = 6.283185 * (uv.y*2.0 - uv.x*6.0) + 0.38*time;
        float wave = sin(uv.x*37.699 + time*1.6);
        float swell = .072*cos(twist) + .028*wave + energy*(.095 + .11*wave);
        vec3 pos = position + normal*swell;
        vec4 view = modelViewMatrix*vec4(pos,1.);
        vNormal = normalMatrix*normal;
        p = view.xyz;
        gl_Position = projectionMatrix*view;
      }`,
    fragmentShader:`
      varying vec3 vNormal, p;
      varying vec2 coord;
      uniform float time, energy;
      float strip(float x, float center, float size, float blur){
        return 1.0 - smoothstep(size, size+blur,abs(x-center));
      }
      void main() {
        vec3 N = normalize(vNormal);
        vec3 V = normalize(vec3(-p.xy*.047,1.));
        vec3 R = reflect(-V,N);
        float edge = 1. - max(0.,dot(V,N));
        float phase = 6.283185*coord.x;
        float angle = 6.283185*coord.y;
        float bend = .7*sin(phase*3. + time*.19) + .54*cos(angle*2.+phase*6.);
        float pearl = dot(R,vec3(.35,.84,-.34)) + bend*.28;
        vec3 indigo = vec3(.14,.20,.61), aqua = vec3(.22,.88,1.);
        vec3 iris = mix(indigo,vec3(.65,.47,1.), .5+.5*cos(phase*2.-angle + time*.31));
        iris = mix(iris,aqua,smoothstep(-.15,.95,sin(phase*3.+angle+time*.24)));
        iris = mix(iris,vec3(1.,.63,.54),.89*pow(.5+.5*cos(phase*4.-angle+time*.21),6.0));
        vec3 ink = vec3(.033,.047,.17);
        vec3 c = mix(iris, vec3(.91,.96,1.), .32 + .33*pearl);
        c = mix(c,iris,.68*strip(pearl,.06,.16,.4));
        c = mix(c,ink,.73*strip(pearl,-.48,.015,.25));
        c += .35*strip(pearl,-.23,.02,.16);
        // Cool studio reflections and warm grazing highlights through the coat.
        float lamp = dot(R,normalize(vec3(-.54,.8,.34)));
        c = mix(c,vec3(1.),smoothstep(.28,.97,lamp));
        c += vec3(.39,.46,.55)*strip(pearl,.53,.045,.035);
        c += vec3(.53,.38,.29)*strip(pearl,-.69,.035,.15);
        c += .36*strip(R.x-.38*R.y, .76, .018,.065);
        c *= .72+.28*smoothstep(-1.3,.7,p.z+15.);
        c += .14*energy;
        c = mix(c,ink,.62*strip(edge,.68,.008,.095));
        c += vec3(.47,.65,.74)*strip(edge,.81,.014,.08);
        c = mix(c,vec3(.93,.96,1.),.8*smoothstep(.85,1.,edge));
        gl_FragColor = vec4(c,1.);
      }`,
  });
  return new THREE.Mesh(mesh,material);
}
