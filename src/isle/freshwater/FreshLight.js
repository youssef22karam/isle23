// The sun's light on whatever lies under fresh water: the dancing net the surface draws on the bed, the stones
// and the weed.
//
// The open sea's caustics are worked out from its own waves (ocean/Caustics.js: light splatted through the real
// surface). Inland the surface is all but still - a lake keeps a twentieth of the sea's swell, a marsh a
// hundredth (InlandWater's INLAND_CALM) - so that method, right as it is, leaves a lake bed evenly and flatly
// lit: there are no waves to gather the light. But the light under a lake is never even. Wind ripples a few
// centimetres high, far too small for the wave model to carry, are exactly what focus sunlight into bright
// threads on a bed a metre or three down.
//
// So inland the net is drawn the way the kelp forest drew it (kelp3: water.ts `threads` and `caustics`):
//
//   - Dave Hoskins' tileable water caustic (MIT, Shadertoy MdlXz8): bright threads where the light gathers;
//   - looked up where each point's light came in through the surface: traced up the sun's own refracted way, so
//     the net slides over a stone's flank as the sun moves and lies true on the bed, the rocks and the plants;
//   - its colours parted a little the deeper the light has come (red to one side, blue to the other);
//   - brighter and darker in slow patches, as the larger ripples focus the light and spread it;
//   - finest and already sharp in knee-deep water (wind ripples come to a focus within a hand's depth: the bright
//     net on the stones of a clear shallow is the most familiar sight fresh water has), broader below, soft just
//     under the surface where the light has not yet gathered, and lost in the scatter far down;
//   - melted into its own average wherever a thread is finer than the pixel it is seen through.
//
// It is returned as a factor on the direct light with a mean of one: the net moves light about, it does not add
// any, so a bed is as bright on the whole as it was and only now has the light and dark it should.
import { ShaderModule, commonModule } from '../engine/webgpu.js';
// The mean of the thread pattern over place and time (measured by summing threadsAt, below, over a tile at two
// dozen moments: mean 0.053, median 0.029, one point in a hundred over 0.32, never over 0.56), and how much the
// net gathers into its threads. With a gain of six the bed between the threads keeps 0.7 to 0.85 of its light and
// the threads carry one and a half to four times it: the mean stays one.
export const NET_MEAN = 0.0532;
export const NET_GAIN = 6;
// Each water's own net (lake, river, wetland): metres to a cell of it, and how strongly it shows. A river's
// broken surface draws a tight quick net; a marsh's, stained and half covered, a broad faint one.
export const NET_CELL = [ 1.5, 0.95, 2.1 ];
export const NET_POWER = [ 1.0, 0.85, 0.5 ];
const f = ( x ) => x.toFixed( 4 );
const LIGHT_WGSL = /* wgsl */`
// Bright threads where the light gathers: one tile to a unit of uv. (Written without the original's divisions by
// a sine, which pass through nothing: the same value, and nothing to go wrong on a phone.)
fn freshThreads( uv: vec2f, t: f32 ) -> f32 {
	let p = fract( uv ) * 6.28318530718 - 250.0;
	var i = p;
	var c = 1.0;
	for ( var n = 0; n < 3; n++ ) {
		let tt = t * ( 1.0 - 3.5 / f32( n + 1 ) );
		i = p + vec2f( cos( tt - i.x ) + sin( tt + i.y ), sin( tt - i.y ) + cos( tt + i.x ) );
		let sn = sin( i.x + tt );
		let cs = cos( i.y + tt );
		c += abs( sn * cs ) / ( 0.005 * sqrt( p.x * p.x * cs * cs + p.y * p.y * sn * sn + 1e-8 ) );
	}
	c = 1.15 - pow( c / 3.0, 1.35 );
	return pow( abs( c ), 7.0 );
}
// seaLight: the open sea's own caustic factor here. P, N: the point and its normal. d: metres of water over it.
// gdx, gdy: how far across the ground one pixel reaches there.
fn freshLight( seaLight: vec3f, P: vec3f, N: vec3f, d: f32, gdx: vec2f, gdy: vec2f ) -> vec3f {
	let inl = terrainInland( P.xz );
	if ( inl.w < 0.004 ) { return seaLight; }
	let sum = max( inl.x + inl.y + inl.z, 1e-3 );
	// (the net is finer in the shallows: small ripples come to a focus within a hand's depth, long ones far down)
	let cell = ( inl.x * ${ f( NET_CELL[ 0 ] ) } + inl.y * ${ f( NET_CELL[ 1 ] ) } + inl.z * ${ f( NET_CELL[ 2 ] ) } ) / sum * mix( 0.5, 1.0, smoothstep( 0.2, 2.5, d ) );
	let power = ( inl.x * ${ f( NET_POWER[ 0 ] ) } + inl.y * ${ f( NET_POWER[ 1 ] ) } + inl.z * ${ f( NET_POWER[ 2 ] ) } ) / sum;
	// up the sun's own way through the water to where this light came in
	let toSun = - refract( - frame.sunDir, vec3f( 0.0, 1.0, 0.0 ), 1.0 / 1.333 );
	let q = P.xz + toSun.xz * ( d / max( toSun.y, 0.25 ) );
	let c = freshThreads( q / ( cell * 4.0 ), frame.time * 0.42 + 23.0 );
	// finer than the pixel it is seen through: its average
	let foot = max( length( gdx ), length( gdy ) );
	let seen = 1.0 - smoothstep( 0.035, 0.2, foot / cell );
	// the colours part a little the deeper the light has come
	let split = min( d * 0.15, 0.35 );
	let net = mix( vec3f( ${ f( NET_MEAN ) } ), vec3f( c * ( 1.0 + split ), c, c * ( 1.0 - split ) ), seen );
	// brighter and darker in slow patches, as the larger ripples focus the light and spread it
	let focus = perlin3( vec3f( q.x * 0.07, frame.time * 0.05, q.y * 0.07 ) ) * 0.45 + 1.0;
	// soft just under the surface; lost in the scatter far down; gone with the sun
	let formed = smoothstep( 0.04, 0.9, d ) * ( 1.0 - smoothstep( 7.0, 16.0, d ) * 0.6 ) * sat( frame.sunDir.y * 6.0 ) * power;
	// what the threads take, the water between them gives up: a mean of one
	let fresh = ( vec3f( 1.0 - ${ f( NET_MEAN * NET_GAIN ) } * formed ) + net * ( ${ f( NET_GAIN ) } * formed ) ) * mix( 1.0, focus, formed );
	return mix( seaLight, fresh, inl.w );
}
`;
// terrainModule: the terrain's own shader module (terrainInland: which water lies over a place).
export function createFreshLight( terrainModule ) {
	return new ShaderModule( { name: 'freshLight', deps: [ commonModule, terrainModule ], code: LIGHT_WGSL } );
}
// The same thread pattern on the processor, to measure it by (see NET_MEAN) and for anything that wants to know
// how bright the net is at a place.
export function threadsAt( u, v, t ) {
	const TAU = 6.28318530718, px = ( u - Math.floor( u ) ) * TAU - 250, py = ( v - Math.floor( v ) ) * TAU - 250;
	let ix = px, iy = py, c = 1;
	for ( let n = 0; n < 3; n ++ ) {
		const tt = t * ( 1 - 3.5 / ( n + 1 ) );
		const nx = px + Math.cos( tt - ix ) + Math.sin( tt + iy ), ny = py + Math.sin( tt - iy ) + Math.cos( tt + ix );
		ix = nx;
		iy = ny;
		const sn = Math.sin( ix + tt ), cs = Math.cos( iy + tt );
		c += Math.abs( sn * cs ) / ( 0.005 * Math.sqrt( px * px * cs * cs + py * py * sn * sn + 1e-8 ) );
	}
	c = 1.15 - Math.pow( c / 3, 1.35 );
	return Math.pow( Math.abs( c ), 7 );
}
