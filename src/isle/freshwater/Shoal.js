// Shoals of small silver fish in the water round the eye.
//
// Like the specks and the bubbles (Motes.js), no fish is simulated: each finds its own place in the vertex stage
// from its number and the clock. Water is divided into squares; a square may hold one shoal (more often in a lake
// than a river, seldom in a marsh), which wanders a slow loop about its home, keeps between the bed and the surface
// wherever it goes - it asks the terrain how deep the water is under it, and is not there at all where the water is
// too thin - and gives the swimmer room. Each fish keeps its own shifting place in the shoal and swims with a wave
// down its body. They are lit like everything else under water, so the caustics run over their flanks.
import { Vector3, InstancedBufferGeometry, Float32BufferAttribute, Mesh } from '../engine/index.js';
import { Material } from '../engine/webgpu.js';
import { LAYERS } from '../core/SceneRenderer.js';
import { hashModule } from './Motes.js';
const SQUARES = 9; // shoals looked for: three squares by three about the eye
// One fish, a unit long, nose toward +z: a body of diamond sections, a forked tail and a back fin.
function buildFish( count ) {
	const position = [], normal = [], index = [];
	const rings = [ [ 0.5, 0.012, 0.006 ], [ 0.3, 0.1, 0.045 ], [ 0.05, 0.13, 0.055 ], [ - 0.25, 0.085, 0.035 ], [ - 0.4, 0.03, 0.01 ] ]; // z, half height, half width
	for ( const [ z, h, w ] of rings ) {
		position.push( 0, h, z, w, 0, z, 0, - h * 0.9, z, - w, 0, z );
		normal.push( 0, 1, 0, 1, 0, 0, 0, - 1, 0, - 1, 0, 0 );
	}
	for ( let r = 0; r < rings.length - 1; r ++ ) for ( let s = 0; s < 4; s ++ ) {
		const a = r * 4 + s, b = r * 4 + ( s + 1 ) % 4, c = a + 4, d = b + 4;
		index.push( a, b, c, b, d, c );
	}
	// fins: flat, seen from both sides
	const fin = ( pts ) => {
		const first = position.length / 3;
		for ( const p of pts ) {
			position.push( 0, p[ 0 ], p[ 1 ] );
			normal.push( 1, 0, 0 );
		}
		for ( let i = 1; i < pts.length - 1; i ++ ) index.push( first, first + i, first + i + 1 );
	};
	fin( [ [ 0, - 0.38 ], [ 0.13, - 0.54 ], [ 0, - 0.47 ], [ - 0.13, - 0.54 ] ] );
	fin( [ [ 0.12, 0.1 ], [ 0.19, - 0.06 ], [ 0.09, - 0.2 ] ] );
	const g = new InstancedBufferGeometry();
	g.setAttribute( 'position', new Float32BufferAttribute( position, 3 ) );
	g.setAttribute( 'normal', new Float32BufferAttribute( normal, 3 ) );
	g.setIndex( index );
	g.instanceCount = count;
	return g;
}
export class Shoal {
	// terrain: the TerrainGPU (its module gives the bed's height and the kind of water in the shader), or null.
	// each: fish to a shoal. pitch: metres to a square of water.
	constructor( { scene, terrain = null, each = 22, pitch = 14 } ) {
		const T = !! ( terrain && terrain.module );
		const material = this.material = new Material( {
			name: 'FreshwaterShoal',
			side: 'double',
			color: [ 0.3, 0.32, 0.3 ],
			roughness: 0.32,
			modules: T ? [ hashModule, terrain.module ] : [ hashModule ],
			uniforms: {
				camPos: [ 'vec3f', new Vector3() ],
				pitch: [ 'f32', pitch ],
				bed: [ 'f32', - 3 ], // where the bed lies when there is no terrain to ask
			},
			varyings: { vBack: 'f32', vSilver: 'f32' },
			vertex: /* wgsl */`
	let slot = v.instance % ${ SQUARES }u;
	let fid = f32( v.instance );
	// shoals: at most one to a square of water, a square each way from the eye
	let cell = floor( mat.camPos.xz / mat.pitch ) + vec2f( f32( slot % 3u ), f32( slot / 3u ) ) - 1.0;
	let hs = hash22( cell + 17.0 );
	let home = ( cell + 0.2 + hs * 0.6 ) * mat.pitch;
	// the shoal wanders a slow loop about its home water
	let t = frame.time * ( 0.1 + hs.x * 0.06 ) + hs.y * 40.0;
	var c = home + vec2f( cos( t ), sin( t * 1.31 ) ) * ( 2.5 + hs.x * 3.0 );
	// ... and gives the swimmer room
	let away = c - mat.camPos.xz;
	let gap = max( length( away ), 0.01 );
	c += away / gap * max( 2.2 - gap, 0.0 );
	let dir = normalize( vec2f( - sin( t ), cos( t * 1.31 ) * 1.31 ) );
	let side = vec2f( - dir.y, dir.x );
${ T ? `	let bed = terrainHeightAt( c );
	let inl = terrainInland( c );
	// lakes hold the most fish, marshes the fewest
	let rate = 0.5 * ( 1.0 - inl.w ) + inl.x * 0.85 + inl.y * 0.6 + inl.z * 0.35;` : `	let bed = mat.bed;
	let rate = 1.0;` }
	let depth = frame.seaLevel - bed;
	let live = step( 0.9, depth ) * step( hash21( cell + 5.3 ), rate );
	// each fish keeps its own place in the shoal, never quite still in it
	let fh = moteHash3( fid * 0.371 + 2.0 );
	let own = ( fh - 0.5 ) * 2.0 + vec3f( sin( frame.time * 0.7 + fid ), sin( frame.time * 0.9 + fid * 1.7 ), sin( frame.time * 0.6 + fid * 2.3 ) ) * 0.12;
	// between the bed and the surface, wherever the shoal has got to
	let level = mix( bed + 0.4, frame.seaLevel - 0.35, 0.42 + 0.2 * sin( t * 0.7 + hs.x * 9.0 ) );
	let place = vec3f( c.x, level, c.y ) + vec3f( dir.x, 0.0, dir.y ) * ( own.x * 0.9 ) + vec3f( side.x, 0.0, side.y ) * ( own.z * 0.45 ) + vec3f( 0.0, own.y * min( depth * 0.2, 0.45 ), 0.0 );
	// swimming is a wave down the body, widest at the tail
	let size = ( 0.08 + fh.x * 0.06 ) * live;
	let z = v.position.z;
	let wag = sin( frame.time * ( 9.0 + fh.y * 4.0 ) + fid * 1.3 + z * 5.0 ) * 0.1 * ( 0.6 - z );
	let lp = vec3f( v.position.x + wag, v.position.y, z ) * size;
	v.useWorld = true;
	v.worldPos = place + vec3f( dir.x, 0.0, dir.y ) * lp.z + vec3f( side.x, 0.0, side.y ) * lp.x + vec3f( 0.0, lp.y, 0.0 );
	v.worldNormal = vec3f( dir.x, 0.0, dir.y ) * v.normal.z + vec3f( side.x, 0.0, side.y ) * v.normal.x + vec3f( 0.0, v.normal.y, 0.0 );
	o.vBack = v.normal.y;
	o.vSilver = fh.z;
`,
			surface: /* wgsl */`
	// dark along the back, silver on the flanks, pale beneath
	let back = smoothstep( 0.1, 0.8, in.vs.vBack );
	let belly = smoothstep( -0.1, -0.8, in.vs.vBack );
	var albedo = mix( vec3f( 0.5, 0.54, 0.52 ), vec3f( 0.07, 0.09, 0.06 ), back );
	albedo = mix( albedo, vec3f( 0.75, 0.76, 0.72 ), belly );
	s.albedo = albedo * ( 0.85 + 0.3 * in.vs.vSilver );
	s.roughness = 0.32;
	s.metalness = 0.35 * ( 1.0 - back );
`,
		} );
		this.mesh = new Mesh( buildFish( SQUARES * each ), material );
		this.mesh.name = 'freshwater shoal';
		this.mesh.frustumCulled = false;
		this.mesh.castShadow = false;
		this.mesh.layers.set( LAYERS.OPAQUE );
		scene.add( this.mesh );
	}
	update( camera, { bed } = {} ) {
		this.material.uniforms.camPos.value.copy( camera.position );
		if ( bed !== undefined ) this.material.uniforms.bed.value = bed;
	}
}
