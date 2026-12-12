'use strict';
// Real-time red supergiant behind the interface. A single fragment shader
// draws the convective surface, limb darkening, corona and background stars.
// If WebGL is unavailable the static artwork underneath stays visible.
(() => {
  const cosmos = document.querySelector('.cosmos');
  const canvas = document.getElementById('star');
  if (!cosmos || !canvas) return;
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' });
  if (!gl) return;

  const VERTEX = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
  const FRAGMENT = `
precision highp float;
uniform vec2 uRes;      // drawing buffer size
uniform vec2 uCenter;   // star centre, buffer pixels
uniform float uRadius;  // star radius, buffer pixels
uniform float uTime;
uniform float uDim;     // 1 = full brightness, lower while reading a conversation
uniform float uPulse;   // 0..1 while the model is generating

float hash(vec3 p){p=fract(p*vec3(.1031,.1030,.0973));p+=dot(p,p.yxz+33.33);return fract((p.x+p.y)*p.z);}
float noise(vec3 p){
  vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm3(vec3 p){float s=0.,a=.5;for(int i=0;i<3;i++){s+=a*noise(p);p=p*2.03+vec3(13.1,7.7,3.3);a*=.5;}return s/.875;}
float fbm5(vec3 p){float s=0.,a=.5;for(int i=0;i<5;i++){s+=a*noise(p);p=p*2.03+vec3(13.1,7.7,3.3);a*=.5;}return s/.96875;}

// Black-body-like ramp for a ~3500 K photosphere: ember, deep red, orange, pale gold.
vec3 ramp(float t){
  t=clamp(t,0.,1.);
  vec3 c=mix(vec3(.030,.002,.003),vec3(.30,.016,.012),smoothstep(0.,.30,t));
  c=mix(c,vec3(.78,.085,.025),smoothstep(.24,.56,t));
  c=mix(c,vec3(1.,.36,.07),smoothstep(.52,.80,t));
  return mix(c,vec3(1.,.72,.38),smoothstep(.80,1.,t));
}

vec3 starfield(vec2 frag,float scale,float seed){
  vec2 g=frag/scale,id=floor(g),f=fract(g);
  float h=hash(vec3(id,seed));
  if(h<.72)return vec3(0.);
  vec2 pos=vec2(hash(vec3(id,seed+1.)),hash(vec3(id,seed+2.)))*.8+.1;
  float size=mix(.012,.05,pow(hash(vec3(id,seed+3.)),6.));
  float twinkle=.75+.25*sin(uTime*(.6+h*2.)+h*40.);
  float d=length(f-pos);
  vec3 tint=mix(vec3(.75,.85,1.),vec3(1.,.82,.7),hash(vec3(id,seed+4.)));
  return tint*smoothstep(size,0.,d)*twinkle*(.6+.9*h);
}

void main(){
  vec2 frag=gl_FragCoord.xy;
  vec2 p=(frag-uCenter)/uRadius;
  float t=uTime;
  // A supergiant is not a perfect ball: the outline bulges slowly and the star breathes.
  vec2 dir=normalize(p+1e-5);
  float lump=noise(vec3(dir*1.7,t*.02))-.5;
  float r=length(p)/(1.+.035*lump+.008*sin(t*.21));
  vec3 col=vec3(0.);

  // Faint warm dust far from the star, then the stars themselves.
  float dust=fbm3(vec3(p*.55,t*.008)+4.);
  col+=vec3(.055,.008,.006)*pow(dust,3.)*smoothstep(4.,.9,r)*2.2;
  vec3 stars=starfield(frag,uRes.y/9.,3.)+.6*starfield(frag,uRes.y/19.,11.);

  float d=max(r-1.,0.);
  // Corona: tight chromosphere, streamers that follow the turbulent surface, wide halo.
  float streams=fbm3(vec3(dir*2.6,t*.025)+vec3(0.,0.,d*1.3));
  float plumes=fbm3(vec3(dir*6.5,d*3.5-t*.06)+7.);
  float glow=exp(-d*16.)*.5+exp(-d*4.2)*(.10+.75*streams*streams)+exp(-d*8.)*plumes*plumes*.9+.030/(.25+d*d);
  vec3 coronaTint=mix(vec3(1.,.36,.10),vec3(.62,.045,.03),smoothstep(0.,.7,d));
  vec3 corona=coronaTint*glow*(1.+.35*uPulse);

  if(r<1.){
    float z=sqrt(1.-r*r);
    vec3 n=vec3(p/max(length(p),1e-5)*r,z);
    // Tilted axis, very slow rotation.
    float a=t*.010,ca=cos(a),sa=sin(a);
    vec3 s=vec3(n.x*ca+n.z*sa,n.y,-n.x*sa+n.z*ca);
    s=vec3(s.x,s.y*.94+s.z*.34,-s.y*.34+s.z*.94);
    // Domain-warped noise gives a few giant convection cells with boiling detail inside.
    vec3 w=vec3(fbm3(s*1.3+vec3(0.,t*.018,0.)),fbm3(s*1.3+vec3(5.2,1.3,t*.018)),fbm3(s*1.3+vec3(9.1,t*.018,2.8)));
    float cells=fbm5(s*1.5+w*1.8+vec3(0.,0.,t*.006));
    float boil=fbm5(s*4.4+w*2.8-vec3(t*.02));
    float lanes=1.-abs(2.*fbm3(s*6.+w*3.4+vec3(t*.012))-1.);
    float veins=1.-abs(2.*fbm3(s*13.+w*5.+vec3(-t*.02))-1.);
    float grain=noise(s*42.+vec3(t*.12));
    // Dark, cooler crust between cells; glowing fissures where hot gas wells up.
    float body=smoothstep(.36,.72,cells*.6+boil*.4);
    float heat=.11+.46*body+.36*pow(lanes,8.)*(.3+body)+.18*pow(veins,10.)+.06*(grain-.5);
    heat+=uPulse*.07*(.5+.5*sin(t*2.4+cells*9.));
    // Limb darkening and reddening towards the edge.
    float limb=mix(.10,1.,pow(z,.62));
    vec3 surface=ramp(heat*mix(.60,1.,z))*limb*1.9;
    surface.gb*=mix(.55,1.,z);
    surface+=vec3(1.,.30,.08)*pow(1.-z,3.2)*.42;
    float edge=smoothstep(1.,.965,r);
    col=mix(col+corona,surface,edge);
  }else{
    col+=stars*exp(-glow*5.)+corona;
  }

  col*=uDim;
  // Filmic roll-off keeps the hot cells from clipping to white.
  col=1.-exp(-col*1.05);
  col=pow(col,vec3(.90));
  vec2 q=frag/uRes;
  col*=.72+.28*smoothstep(1.25,.25,length(q-.5)*1.25);
  col+=(hash(vec3(frag,fract(t)*91.))-.5)/255.;
  gl_FragColor=vec4(col,1.);
}`;

  function compile(type, source) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source); gl.compileShader(shader);
    return gl.getShaderParameter(shader, gl.COMPILE_STATUS) ? shader : null;
  }
  const vs = compile(gl.VERTEX_SHADER, VERTEX), fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
  if (!vs || !fs) return;
  const program = gl.createProgram();
  gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const position = gl.getAttribLocation(program, 'p');
  gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
  const uniform = name => gl.getUniformLocation(program, name);
  const U = { res: uniform('uRes'), center: uniform('uCenter'), radius: uniform('uRadius'), time: uniform('uTime'), dim: uniform('uDim'), pulse: uniform('uPulse') };

  let scale = Math.min(window.devicePixelRatio || 1, 1.25);   // render scale; lowered automatically on slow GPUs
  let paused = false, alive = true, frame = 0, last = 0, clock = 40, slowFrames = 0;
  let dim = 1, dimTarget = 1, pulse = 0, pulseTarget = 0;
  const pointer = { x: 0, y: 0, tx: 0, ty: 0 };

  function resize() {
    canvas.width = Math.max(2, Math.round(innerWidth * scale));
    canvas.height = Math.max(2, Math.round(innerHeight * scale));
    gl.viewport(0, 0, canvas.width, canvas.height);
  }
  function draw() {
    const w = canvas.width, h = canvas.height, wide = innerWidth > 800;
    // Desktop: the star rises behind the workspace, right of the sidebar. Mobile: it crowns the page.
    const sidebar = wide ? (innerWidth > 1150 ? 254 : 235) : 0;
    const cx = (sidebar + (innerWidth - sidebar) * (wide ? 0.62 : 0.5) + pointer.x * 14) / innerWidth * w;
    const cy = (1 - (wide ? 0.47 : 0.30) + pointer.y * 0.012) * h;
    const radius = (wide ? Math.min(innerHeight * 0.46, (innerWidth - sidebar) * 0.36) : innerWidth * 0.62) / innerHeight * h;
    gl.uniform2f(U.res, w, h); gl.uniform2f(U.center, cx, cy); gl.uniform1f(U.radius, radius);
    gl.uniform1f(U.time, clock); gl.uniform1f(U.dim, dim); gl.uniform1f(U.pulse, pulse);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  function tick(now) {
    frame = 0;
    if (paused || !alive) return;
    frame = requestAnimationFrame(tick);
    const elapsed = now - last;
    if (elapsed < 31) return;                      // ~30 fps is plenty for slow convection
    last = now;
    const step = Math.min(elapsed, 100) / 1000;
    clock += step * (1 + pulse * 1.5);
    dim += (dimTarget - dim) * Math.min(1, step * 2.5);
    pulse += (pulseTarget - pulse) * Math.min(1, step * 2);
    pointer.x += (pointer.tx - pointer.x) * Math.min(1, step * 2);
    pointer.y += (pointer.ty - pointer.y) * Math.min(1, step * 2);
    const started = performance.now();
    draw();
    // Adapt quality: if frames keep arriving late, render fewer pixels.
    if (elapsed > 60 || performance.now() - started > 24) slowFrames++; else slowFrames = Math.max(0, slowFrames - 1);
    if (slowFrames > 20 && scale > 0.4) { scale *= 0.75; slowFrames = 0; resize(); }
  }
  function start() { if (!frame && !paused && alive) { last = performance.now() - 31; frame = requestAnimationFrame(tick); } }

  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); alive = false; cosmos.classList.remove('live'); });
  window.addEventListener('resize', () => { resize(); if (paused) draw(); });
  window.addEventListener('pointermove', e => {
    pointer.tx = e.clientX / innerWidth - 0.5; pointer.ty = e.clientY / innerHeight - 0.5;
  }, { passive: true });

  resize(); draw();
  cosmos.classList.add('live');

  window.stellar = {
    setPaused(value) {
      paused = Boolean(value);
      if (paused) { cancelAnimationFrame(frame); frame = 0; dim = dimTarget; pulse = pulseTarget; if (alive) draw(); } else start();
    },
    // 1 on the welcome screen; lower while a conversation is on screen.
    setDim(value) { dimTarget = value; if (paused && alive) { dim = value; draw(); } },
    // The star brightens and churns faster while the model is generating.
    setActivity(value) { pulseTarget = value ? 1 : 0; if (paused && alive) { pulse = pulseTarget; draw(); } },
  };
  start();
})();
