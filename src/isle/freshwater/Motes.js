// What hangs and rises in the water: specks of silt and plankton, and strings of bubbles from the bed.
//
// Neither is simulated and neither costs the CPU anything: every speck and bubble finds its own place in the
// vertex stage from its number and the clock.
//
//   specks   fill a box that goes with the eye, carried along by the current of the water the eye is in (fast and
//            thick in a river, slow and sparse in a lake, thick and all but still in a marsh), lit by the daylight
//            left at their depth and glinting where a shaft of sun passes through them.
//   bubbles  rise in bursts from seeps in the bed: at most one seep to a seven-metre square, most of them in marsh
//            mud (marsh gas), few under lakes and rivers. Each string starts at the bed where it is and ends at the
//            surface, so it is as long as the water is deep.
//
// Both are small depth-writing discs in the opaque pass, so the water in front of them (UnderwaterView.js) fades
// each one at its own distance.
import { Vector2, Vector3, PlaneGeometry, InstancedBufferGeometry, Mesh } from '../engine/index.js';
import { ShaderModule, Material } from '../engine/webgpu.js';
import { LAYERS } from '../core/SceneRenderer.js';
export const hashModule = new ShaderModule( { name: 'moteHash', code: /* wgsl */`
fn moteHash3( n: f32 ) -> vec3f { return fract( sin( vec3f( n, n + 17.13, n + 43.71 ) ) * vec3f( 43758.5453, 22578.1459, 19642.3490 ) ); }
` } );
function quads( count ) {
	const quad = new PlaneGeometry( 1, 1 );
	const g = new InstancedBufferGeometry();
	g.index = quad.index;
	g.setAttribute( 'position', quad.getAttribute( 'position' ) );
	g.setAttribute( 'uv', quad.getAttribute( 'uv' ) );
	g.instanceCount = count;
	return g;
}
// a quad turned to face the eye: the camera's right and up in the world
const FACING = /* wgsl */`
	let right = vec3f( frame.view[ 0 ][ 0 ], frame.view[ 1 ][ 0 ], frame.view[ 2 ][ 0 ] );
	let up = vec3f( frame.view[ 0 ][ 1 ], frame.view[ 1 ][ 1 ], frame.view[ 2 ][ 1 ] );
`;
export class Motes {
	// terrain: the TerrainGPU (its module gives the bed's height and the kind of water in the shaders), or null
	constructor( { scene, terrain = null, count = 9000, box = 9 } ) {
		const T = !! ( terrain && terrain.module );
		const modules = T ? [ hashModule, terrain.module ] : [ hashModule ];
		const specks = this.specks = new Material( {
			name: 'FreshwaterSpecks',
			lit: false,
			modules,
			uniforms: {
				camPos: [ 'vec3f', new Vector3() ],
				box: [ 'f32', box ],
				sigT: [ 'vec3f', new Vector3( 0.4, 0.1, 0.1 ) ],
				shown: [ 'f32', count ],
				tint: [ 'vec3f', new Vector3( 0.9, 1, 0.95 ) ],
				grain: [ 'f32', 1 ],
				flow: [ 'vec2f', new Vector2() ],
			},
			varyings: { vFade: 'f32', vLight: 'vec3f' },
			vertex: /* wgsl */`
	let id = f32( v.instance );
	let h = moteHash3( id * 0.7131 );
	let h2 = moteHash3( id * 1.3917 + 5.1 );
	let B = mat.box;
	// carried along by the current, sinking a little, in a box that goes with the eye
	let drift = vec3f( mat.flow.x, - 0.012, mat.flow.y ) * frame.time + ( h2 - 0.5 ) * ( frame.time * 0.03 );
	let local = ( fract( h + drift / B - mat.camPos / B ) - 0.5 ) * B;
	var p = mat.camPos + local;
	p += vec3f( sin( frame.time * 0.4 + id ), cos( frame.time * 0.31 + id * 1.7 ), sin( frame.time * 0.37 + id * 0.6 ) ) * 0.05;
	let depth = frame.seaLevel - p.y;
	// a few millimetres across, the odd fleck larger
	let size = ( mix( 0.0025, 0.007, h2.x * h2.x ) + select( 0.0, 0.01, h2.y > 0.985 ) ) * mat.grain;
	let pv = frame.view * vec4f( p, 1.0 );
	// none at the box's edge or right against the lens, none in the air, none in the ground
	var fade = smoothstep( B * 0.5, B * 0.32, length( local ) ) * smoothstep( 0.1, 0.35, - pv.z );
	fade *= smoothstep( 0.0, 0.06, depth ) * step( id, mat.shown );
${ T ? '\tfade *= smoothstep( 0.0, 0.08, p.y - terrainHeightAt( p.xz ) );' : '' }
${ FACING }
	let q = v.position.xy * ( size * fade );
	// a glint where a shaft of sun passes through: the same drifting cells the shafts are cut from
	let Ls = refract( - frame.sunDir, vec3f( 0.0, 1.0, 0.0 ), 1.0 / 1.333 );
	let e = ( p.xz - Ls.xz * ( depth / max( - Ls.y, 0.2 ) ) ) * 0.85;
	let glint = pow( sat( sin( e.x * 1.9 + sin( e.y * 1.3 + frame.time * 0.5 ) * 1.5 + frame.time * 0.35 ) * 0.5 + 0.5 ), 3.0 );
	let daylight = ( frame.sunColor * ( ( 0.06 + 0.3 * glint ) * max( frame.sunDir.y, 0.0 ) ) + frame.skyIrradiance * 1.1 ) * exp( - mat.sigT * max( depth, 0.0 ) );
	o.vFade = fade;
	o.vLight = daylight * mat.tint;
	v.useWorld = true;
	v.worldPos = p + right * q.x + up * q.y;
	v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
`,
			surface: /* wgsl */`
	let r = length( in.uv - 0.5 ) * 2.0;
	if ( r > 1.0 || in.vs.vFade < 0.02 ) { discard; }
	s.albedo = in.vs.vLight * mix( 1.3, 0.7, r );
	s.emissive = vec3f( 0.0 );
	s.alpha = 1.0;
`,
		} );
		const bubbles = this.bubbles = new Material( {
			name: 'FreshwaterBubbles',
			lit: false,
			modules,
			uniforms: {
				camPos: [ 'vec3f', new Vector3() ],
				shown: [ 'f32', 1 ],
				sigT: [ 'vec3f', new Vector3( 0.4, 0.1, 0.1 ) ],
				bed: [ 'f32', - 3 ], // where the bed lies when there is no terrain to ask
			},
			varyings: { vLight: 'vec3f' },
			vertex: /* wgsl */`
	let slot = v.instance % 49u;
	let k = f32( v.instance / 49u );
	let fid = f32( v.instance );
	let pitch = 8.0;
	// seeps: one per square of the bed, three squares each way from the eye
	let cell = floor( mat.camPos.xz / pitch ) + vec2f( f32( slot % 7u ), f32( slot / 7u ) ) - 3.0;
	let hs = hash22( cell );
	let seep = ( cell + 0.15 + hs * 0.7 ) * pitch;
${ T ? `	let bed = terrainHeightAt( seep );
	let inl = terrainInland( seep );
	let seaW = 1.0 - clamp( inl.w, 0.0, 1.0 );
	let rate = inl.z * 0.85 + inl.x * 0.3 + inl.y * 0.15 + seaW * 0.58;` : `	let bed = mat.bed;
	let seaW = 1.0;
	let rate = 0.6;` }
	let fullDepth = frame.seaLevel - bed;
	// In deep ocean canyons, keep bubble columns streaming through the water band around the swimmer
	let baseB = mix( bed, max( bed, mat.camPos.y - 24.0 ), seaW );
	let span = mix( max( fullDepth, 0.5 ), clamp( min( frame.seaLevel - 0.15, mat.camPos.y + 22.0 ) - baseB, 2.0, 44.0 ), seaW );
	let live = step( hash21( cell + 3.7 ), rate ) * step( 0.45, fullDepth ) * mat.shown;
	let speed = mix( 0.3, 0.95, seaW ) + hash11( fid ) * mix( 0.14, 0.45, seaW );
	let life = fract( frame.time * speed / max( span, 0.5 ) + k * 0.0385 + hs.x );
	let burst = smoothstep( 0.28, 0.58, sin( frame.time * 0.55 + hs.y * 40.0 + k * 0.24 ) * 0.5 + 0.5 );
	let wobR = mix( 0.035, 0.12, seaW ) * life;
	let p = vec3f( seep.x, baseB + life * span, seep.y ) + vec3f( sin( frame.time * 2.8 + fid ), 0.0, cos( frame.time * 2.4 + fid * 1.3 ) ) * wobR;
	let baseSz = mix( 0.005 + 0.011 * hash11( fid + 0.5 ), 0.018 + 0.048 * pow( hash11( fid + 0.5 ), 1.6 ), seaW );
	let size = baseSz * ( 1.0 + life * 0.75 ) * live * burst * smoothstep( 1.0, 0.95, life ) * smoothstep( 0.0, 0.05, life );
${ FACING }
	let q = v.position.xy * ( size * 2.0 );
	let seaTint = mix( vec3f( 1.0 ), vec3f( 0.72, 1.05, 1.18 ), seaW );
	let attD = mix( ( 1.0 - life ) * max( fullDepth, 0.0 ), min( max( frame.seaLevel - p.y, 0.0 ), 18.0 ), seaW );
	o.vLight = ( frame.sunColor * ( 0.24 * max( frame.sunDir.y, 0.08 ) ) + frame.skyIrradiance * 2.1 ) * seaTint * exp( - mat.sigT * attD );
	v.useWorld = true;
	v.worldPos = p + right * q.x + up * q.y;
	v.worldNormal = vec3f( 0.0, 1.0, 0.0 );
`,
			surface: /* wgsl */`
	// Glossy underwater bubble: crisp refractive rim, subtle turquoise sheen, and bright sky specular highlight
	let c = in.uv - 0.5;
	let r = length( c ) * 2.0;
	let rim = smoothstep( 0.56, 0.89, r ) * smoothstep( 1.0, 0.93, r );
	let glint = smoothstep( 0.34, 0.04, length( c - vec2f( - 0.16, 0.17 ) ) * 2.0 );
	let glint2 = smoothstep( 0.22, 0.03, length( c - vec2f( 0.18, - 0.20 ) ) * 2.0 ) * 0.45;
	if ( r > 1.0 || rim + glint + glint2 < 0.24 ) { discard; }
	s.albedo = in.vs.vLight * ( rim * 0.85 + glint * 2.4 + glint2 );
	s.emissive = in.vs.vLight * ( rim * 0.12 + glint * 0.25 );
	s.alpha = 1.0;
`,
		} );
		this.count = count;
		this.speckMesh = new Mesh( quads( count ), specks );
		this.bubbleMesh = new Mesh( quads( 49 * 26 ), bubbles );
		for ( const m of [ this.speckMesh, this.bubbleMesh ] ) {
			m.frustumCulled = false;
			m.castShadow = false;
			m.visible = false;
			m.layers.set( LAYERS.OPAQUE );
			scene.add( m );
		}
	}
	// under: draw them at all. thick: 0..1 of the specks shown. flow: the current, metres a second (x, z).
	update( camera, { under, sigT, tint, thick, flow, bed } ) {
		this.speckMesh.visible = under;
		this.bubbleMesh.visible = under;
		if ( ! under ) return;
		const S = this.specks.uniforms, B = this.bubbles.uniforms;
		S.camPos.value.copy( camera.position );
		B.camPos.value.copy( camera.position );
		S.sigT.value.set( sigT[ 0 ], sigT[ 1 ], sigT[ 2 ] );
		B.sigT.value.set( sigT[ 0 ], sigT[ 1 ], sigT[ 2 ] );
		S.tint.value.set( tint[ 0 ], tint[ 1 ], tint[ 2 ] );
		S.shown.value = this.count * thick;
		S.flow.value.set( flow[ 0 ], flow[ 1 ] );
		if ( bed !== undefined ) B.bed.value = bed;
	}
}
