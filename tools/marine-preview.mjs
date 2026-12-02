// Renders the growth of the sea (src/isle/marine/) to PNGs without a GPU, to judge its models, densities and palette:
//
//   node tools/marine-preview.mjs out-prefix        -> out-prefix-forest.png, out-prefix-reef.png, out-prefix-up.png
//
// It runs the real scatter (Marine.js) over a mock bed that slopes from a beach down to the deep floor, takes the
// instances exactly as they are routed to their levels of detail, and draws the real models with a small software
// rasteriser. The vertex stage (segment stacking, sway, leaf flutter, the specks of light) is a port of
// MarineMaterial.js; the lighting is a plain stand-in for the scene's (sun through the water column, ambient,
// distance fog) - enough to see shape and colour, not the final picture.
import { writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

globalThis.navigator ??= {};
globalThis.window ??= globalThis;
globalThis.document ??= { createElement: () => ( { getContext: () => null, style: {} } ), addEventListener() {} };
const root = join( dirname( fileURLToPath( import.meta.url ) ), '..' );
const { Marine } = await import( pathToFileURL( join( root, 'src/isle/marine/Marine.js' ) ).href );
const { buildManta, buildFish } = await import( pathToFileURL( join( root, 'src/isle/marine/MarineGeometry.js' ) ).href );

const W = 960, H = 540;
const ss = ( a, b, x ) => { const t = Math.min( 1, Math.max( 0, ( x - a ) / ( b - a ) ) ); return t * t * ( 3 - 2 * t ); };
const fract = ( x ) => x - Math.floor( x );
const mix = ( a, b, t ) => a + ( b - a ) * t;
const hAt = ( x, z ) => - ( x + 20 ) / 6 + Math.sin( z / 30 ) * 1.5 + Math.sin( x / 9 + z / 13 ) * 0.35;
const data = { offsetX: 0, offsetZ: 0, worldSample( vx, vz, o ) { o.h = hAt( vx, vz ); o.body = 1; o.wet = 0; return o; }, heightAt: hAt, descriptorAt: () => null, gridFor: () => null };

function crc32( buf ) {

	let c, crc = ~ 0;
	for ( let n = 0; n < buf.length; n ++ ) { c = ( crc ^ buf[ n ] ) & 0xff; for ( let k = 0; k < 8; k ++ ) c = c & 1 ? 0xedb88320 ^ ( c >>> 1 ) : c >>> 1; crc = ( crc >>> 8 ) ^ c; }
	return ~ crc >>> 0;

}
function png( w, h, rgb ) {

	const raw = Buffer.alloc( ( w * 3 + 1 ) * h );
	for ( let y = 0; y < h; y ++ ) { raw[ y * ( w * 3 + 1 ) ] = 0; rgb.copy( raw, y * ( w * 3 + 1 ) + 1, y * w * 3, ( y + 1 ) * w * 3 ); }
	const chunk = ( type, body ) => { const len = Buffer.alloc( 4 ); len.writeUInt32BE( body.length ); const td = Buffer.concat( [ Buffer.from( type ), body ] ); const crc = Buffer.alloc( 4 ); crc.writeUInt32BE( crc32( td ) ); return Buffer.concat( [ len, td, crc ] ); };
	const ihdr = Buffer.alloc( 13 ); ihdr.writeUInt32BE( w, 0 ); ihdr.writeUInt32BE( h, 4 ); ihdr[ 8 ] = 8; ihdr[ 9 ] = 2;
	return Buffer.concat( [ Buffer.from( [ 137, 80, 78, 71, 13, 10, 26, 10 ] ), chunk( 'IHDR', ihdr ), chunk( 'IDAT', deflateSync( raw ) ), chunk( 'IEND', Buffer.alloc( 0 ) ) ] );

}

const SUN = ( () => { const l = Math.hypot( 0.35, 0.9, 0.25 ); return [ 0.35 / l, 0.9 / l, 0.25 / l ]; } )();
const SIG_A = [ 0.42 * 0.8, 0.075 * 0.8, 0.035 * 0.8 ], SIG_T = [ 0.34, 0.075, 0.048 ];
const GAIN = 1, TIME = 3.1;

function render( eye, target, file, { quality = 'high', manta = null } = {} ) {

	const marine = new Marine( { scene: { add() {} }, data, terrainGPU: null, quality } );
	marine.params.fields.eye.value.copy = () => {};
	marine.update( 0, { position: { x: eye[ 0 ], y: eye[ 1 ], z: eye[ 2 ] } }, false, 20000, true );
	const color = new Float32Array( W * H * 3 ), zbuf = new Float32Array( W * H ).fill( Infinity );
	// camera
	let f = [ target[ 0 ] - eye[ 0 ], target[ 1 ] - eye[ 1 ], target[ 2 ] - eye[ 2 ] ]; const fl = Math.hypot( ...f ); f = f.map( ( v ) => v / fl );
	let r = [ - f[ 2 ], 0, f[ 0 ] ]; const rl = Math.hypot( ...r ); r = r.map( ( v ) => v / rl ); // right = f x up
	const u = [ r[ 1 ] * f[ 2 ] - r[ 2 ] * f[ 1 ], r[ 2 ] * f[ 0 ] - r[ 0 ] * f[ 2 ], r[ 0 ] * f[ 1 ] - r[ 1 ] * f[ 0 ] ];
	const focal = ( H / 2 ) / Math.tan( 32 * Math.PI / 180 );
	const project = ( p ) => {

		const x = p[ 0 ] - eye[ 0 ], y = p[ 1 ] - eye[ 1 ], z = p[ 2 ] - eye[ 2 ];
		const cz = x * f[ 0 ] + y * f[ 1 ] + z * f[ 2 ];
		if ( cz < 0.25 ) return null;
		return [ W / 2 + ( x * r[ 0 ] + y * r[ 1 ] + z * r[ 2 ] ) / cz * focal, H / 2 - ( x * u[ 0 ] + y * u[ 1 ] + z * u[ 2 ] ) / cz * focal, cz ];

	};
	// the water between the eye and a thing, and the light that reaches it
	const water = ( depthAt ) => { const k = Math.exp( - 0.045 * Math.max( 0, depthAt ) ); return [ 0.035 * k, 0.33 * k, 0.46 * k ]; };
	const shade = ( alb, P, n, soft, emi ) => {

		const depth = Math.max( 0, - P[ 1 ] ), path = depth / SUN[ 1 ];
		let ndl = n[ 0 ] * SUN[ 0 ] + n[ 1 ] * SUN[ 1 ] + n[ 2 ] * SUN[ 2 ];
		ndl = soft ? Math.abs( ndl ) * 0.6 + 0.3 : Math.max( ndl, 0 ) * 0.85 + 0.15;
		const caust = 1 + 0.35 * Math.sin( P[ 0 ] * 1.7 + P[ 2 ] * 1.1 ) * Math.sin( P[ 2 ] * 1.9 - P[ 0 ] * 0.7 );
		const out = [ 0, 0, 0 ];
		const dist = Math.hypot( P[ 0 ] - eye[ 0 ], P[ 1 ] - eye[ 1 ], P[ 2 ] - eye[ 2 ] );
		const fog = water( - ( eye[ 1 ] + P[ 1 ] ) * 0.5 );
		for ( let c = 0; c < 3; c ++ ) {

			const sun = 3.4 * Math.exp( - SIG_A[ c ] * path ) * ndl * caust;
			const amb = [ 0.16, 0.42, 0.55 ][ c ] * Math.exp( - 0.03 * depth );
			const lit = alb[ c ] * ( sun + amb ) + emi[ c ];
			const T = Math.exp( - SIG_T[ c ] * 0.55 * dist );
			out[ c ] = lit * T + fog[ c ] * ( 1 - T );

		}
		return out;

	};
	// background: the water itself, brighter toward the surface
	for ( let y = 0; y < H; y ++ ) for ( let x = 0; x < W; x ++ ) {

		const dy = ( ( H / 2 - y ) / focal ) * u[ 1 ] + f[ 1 ];
		const k = ss( - 0.4, 0.9, dy ), b = water( - eye[ 1 ] * ( 1 - k ) );
		const i = ( y * W + x ) * 3;
		color[ i ] = b[ 0 ] + 0.12 * k * k; color[ i + 1 ] = b[ 1 ] + 0.3 * k * k; color[ i + 2 ] = b[ 2 ] + 0.3 * k * k;

	}
	let drawn = 0;
	const tri = ( a, b, c, ca, cb, cc ) => {

		const pa = project( a ), pb = project( b ), pc = project( c );
		if ( ! pa || ! pb || ! pc ) return;
		const x0 = Math.max( 0, Math.floor( Math.min( pa[ 0 ], pb[ 0 ], pc[ 0 ] ) ) ), x1 = Math.min( W - 1, Math.ceil( Math.max( pa[ 0 ], pb[ 0 ], pc[ 0 ] ) ) );
		const y0 = Math.max( 0, Math.floor( Math.min( pa[ 1 ], pb[ 1 ], pc[ 1 ] ) ) ), y1 = Math.min( H - 1, Math.ceil( Math.max( pa[ 1 ], pb[ 1 ], pc[ 1 ] ) ) );
		if ( x0 > x1 || y0 > y1 ) return;
		const area = ( pb[ 0 ] - pa[ 0 ] ) * ( pc[ 1 ] - pa[ 1 ] ) - ( pb[ 1 ] - pa[ 1 ] ) * ( pc[ 0 ] - pa[ 0 ] );
		if ( Math.abs( area ) < 1e-6 ) return;
		drawn ++;
		for ( let y = y0; y <= y1; y ++ ) for ( let x = x0; x <= x1; x ++ ) {

			const px = x + 0.5, py = y + 0.5;
			const w0 = ( ( pb[ 0 ] - px ) * ( pc[ 1 ] - py ) - ( pb[ 1 ] - py ) * ( pc[ 0 ] - px ) ) / area;
			const w1 = ( ( pc[ 0 ] - px ) * ( pa[ 1 ] - py ) - ( pc[ 1 ] - py ) * ( pa[ 0 ] - px ) ) / area;
			const w2 = 1 - w0 - w1;
			if ( w0 < 0 || w1 < 0 || w2 < 0 ) continue;
			const z = w0 * pa[ 2 ] + w1 * pb[ 2 ] + w2 * pc[ 2 ], i = y * W + x;
			if ( z >= zbuf[ i ] ) continue;
			zbuf[ i ] = z;
			color[ i * 3 ] = w0 * ca[ 0 ] + w1 * cb[ 0 ] + w2 * cc[ 0 ];
			color[ i * 3 + 1 ] = w0 * ca[ 1 ] + w1 * cb[ 1 ] + w2 * cc[ 1 ];
			color[ i * 3 + 2 ] = w0 * ca[ 2 ] + w1 * cb[ 2 ] + w2 * cc[ 2 ];

		}

	};
	// the bed
	const G = 1.5;
	const sand = ( x, z ) => { const p = [ x, hAt( x, z ), z ]; return [ p, shade( [ 0.62, 0.58, 0.46 ], p, [ 0.16, 0.98, 0 ], false, [ 0, 0, 0 ] ) ]; };
	for ( let x = eye[ 0 ] - 110; x < eye[ 0 ] + 110; x += G ) for ( let z = eye[ 2 ] - 110; z < eye[ 2 ] + 110; z += G ) {

		const a = sand( x, z ), b = sand( x + G, z ), c = sand( x + G, z + G ), d = sand( x, z + G );
		tri( a[ 0 ], b[ 0 ], c[ 0 ], a[ 1 ], b[ 1 ], c[ 1 ] );
		tri( a[ 0 ], c[ 0 ], d[ 0 ], a[ 1 ], c[ 1 ], d[ 1 ] );

	}
	// the growth: MarineMaterial.js' vertex stage, level of detail switched mid-band instead of cross-faded
	const quat = ( q, v ) => {

		const tx = 2 * ( q[ 1 ] * v[ 2 ] - q[ 2 ] * v[ 1 ] ), ty = 2 * ( q[ 2 ] * v[ 0 ] - q[ 0 ] * v[ 2 ] ), tz = 2 * ( q[ 0 ] * v[ 1 ] - q[ 1 ] * v[ 0 ] );
		return [ v[ 0 ] + q[ 3 ] * tx + q[ 1 ] * tz - q[ 2 ] * ty, v[ 1 ] + q[ 3 ] * ty + q[ 2 ] * tx - q[ 0 ] * tz, v[ 2 ] + q[ 3 ] * tz + q[ 0 ] * ty - q[ 1 ] * tx ];

	};
	const sway = ( px, pz, h, t ) => {

		const ph = px * 0.031 + pz * 0.017, a = 0.024 * Math.pow( Math.max( h, 0 ), 1.25 );
		return [ a * ( Math.sin( t * 0.5 + ph + h * 0.09 ) + 0.35 * Math.sin( t * 1.3 + ph * 3 + h * 0.3 ) ), a * ( Math.cos( t * 0.37 + ph * 1.3 + h * 0.07 ) + 0.35 * Math.cos( t * 1.1 + ph * 2 + h * 0.23 ) ) ];

	};
	const pal = ( h ) => ( h < 0.3 ? [ 1, 0.62, 0.08 ] : h < 0.6 ? [ 0.12, 1, 0.22 ] : h < 0.8 ? [ 0.2, 0.85, 1 ] : [ 1, 0.3, 0.8 ] );
	let instances = 0;
	for ( const layer of marine.layerList ) {

		const b = layer.built, dp = layer.mesh.drawParams, nv = b.pos.length / 3;
		const P = new Array( nv ), C = new Array( nv );
		for ( let i = 0; i < layer.n; i ++ ) {

			const o = i * 12, D = layer.data;
			const rootP = [ D[ o ], D[ o + 1 ], D[ o + 2 ] ], sc0 = Math.abs( D[ o + 3 ] ), q = [ D[ o + 4 ], D[ o + 5 ], D[ o + 6 ], D[ o + 7 ] ], tint = [ D[ o + 8 ], D[ o + 9 ], D[ o + 10 ], D[ o + 11 ] ];
			const dist = Math.hypot( rootP[ 0 ] - eye[ 0 ], rootP[ 2 ] - eye[ 2 ] );
			const rnd = fract( q[ 0 ] * 17.13 + q[ 1 ] * 31.71 + q[ 2 ] * 47.37 + q[ 3 ] * 61.93 + tint[ 1 ] * 91.17 + tint[ 0 ] * 37.7 );
			const rnd2 = fract( rnd * 7.31 + tint[ 0 ] * 53.9 + tint[ 2 ] * 11.3 );
			const keep = ( 1 - dp[ 6 ] * ss( dp[ 0 ] * 0.45, dp[ 0 ], dist ) ) * 1.08;
			const fade = ( 1 - ss( dp[ 0 ] * 0.8, dp[ 0 ], dist ) ) * ss( rnd, rnd + 0.08, keep );
			const jd = dist * ( 0.92 + 0.16 * rnd2 );
			if ( fade <= 0.002 || ( dp[ 2 ] > 0 && jd < dp[ 2 ] && D[ o + 3 ] > 0 ) || jd >= dp[ 3 ] ) continue;
			instances ++;
			const hA = tint[ 3 ], sc = sc0 * fade, base = [ rootP[ 0 ], rootP[ 1 ] - hA * ( 1 - fade ), rootP[ 2 ] ];
			for ( let k = 0; k < nv; k ++ ) {

				const kind = b.data[ k * 4 + 2 ];
				const lp = quat( q, [ b.pos[ k * 3 ] * sc, b.pos[ k * 3 + 1 ] * sc, b.pos[ k * 3 + 2 ] * sc ] );
				let wp = [ base[ 0 ] + lp[ 0 ], base[ 1 ] + lp[ 1 ], base[ 2 ] + lp[ 2 ] ];
				let N = quat( q, [ b.nor[ k * 3 ], b.nor[ k * 3 + 1 ], b.nor[ k * 3 + 2 ] ] );
				let col = [ b.col[ k * 3 ], b.col[ k * 3 + 1 ], b.col[ k * 3 + 2 ] ], emi = [ 0, 0, 0 ], soft = false;
				const uu = b.uv[ k * 2 ], ww = b.uv[ k * 2 + 1 ];
				if ( kind > 0.5 ) {

					const zone = tint[ 2 ];
					col = [ col[ 0 ] * tint[ 0 ], col[ 1 ] * tint[ 1 ], col[ 2 ] * 0.5 * ( tint[ 0 ] + tint[ 1 ] ) ];
					if ( zone > 0.5 ) col = [ col[ 1 ] * 0.55 * 1.25, col[ 0 ] * 0.45 * 1.25, col[ 1 ] * 0.95 * 1.25 ];
					const h = Math.max( hA * fade + ( wp[ 1 ] - base[ 1 ] ), 0 ), sw = sway( rootP[ 0 ], rootP[ 2 ], h, TIME );
					if ( kind > 2.5 ) {

						const d = Math.hypot( wp[ 0 ] - eye[ 0 ], wp[ 1 ] - eye[ 1 ], wp[ 2 ] - eye[ 2 ] );
						const size = b.data[ k * 4 ] * sc0, sz = Math.min( Math.max( size, d * 0.0026 ), d * 0.0045 ) * ( 1 - ss( 34, 50, d ) ) * fade;
						wp = [ wp[ 0 ] + sw[ 0 ] + ( r[ 0 ] * uu + u[ 0 ] * ww ) * sz, wp[ 1 ] + ( r[ 1 ] * uu + u[ 1 ] * ww ) * sz, wp[ 2 ] + sw[ 1 ] + ( r[ 2 ] * uu + u[ 2 ] * ww ) * sz ];
						const seed = b.data[ k * 4 + 1 ], tw = Math.pow( 0.5 + 0.5 * Math.sin( TIME * ( 0.35 + 0.9 * fract( Math.sin( seed * 127.1 ) * 43758.5453 ) ) + seed * 100 ), 4 );
						emi = pal( b.data[ k * 4 + 3 ] ).map( ( v ) => v * ( 0.12 + tw * 1.7 ) * 1.3 );
						col = [ 0, 0, 0 ];

					} else {

						if ( kind < 1.5 ) {

							const ph = b.data[ k * 4 + 1 ], amp = ( Math.sin( ph + TIME * 1.1 ) + 0.6 * Math.sin( ph * 0.37 + TIME * 0.8 ) ) * b.data[ k * 4 ] * sc;
							wp = [ wp[ 0 ] + N[ 0 ] * amp, wp[ 1 ] + N[ 1 ] * amp, wp[ 2 ] + N[ 2 ] * amp ];
							// (per vertex u is +-1: the blade's edge tone; its dark midrib is a per-pixel matter)
							col = col.map( ( v ) => v * mix( 0.5, 1.12, ww ) * 0.86 * GAIN );
							soft = true;
							emi = col.map( ( v ) => v * b.data[ k * 4 + 3 ] * 1.2 );

						} else col = col.map( ( v ) => v * GAIN );
						wp[ 0 ] += sw[ 0 ]; wp[ 2 ] += sw[ 1 ];

					}

				} else {

					const m = Math.sin( wp[ 0 ] * 9.1 + wp[ 1 ] * 7.3 ) * Math.sin( wp[ 2 ] * 8.3 - wp[ 1 ] * 5.1 );
					col = [ 0, 1, 2 ].map( ( c ) => tint[ c ] * ( 0.45 + 0.75 * ww * ww ) * ( 0.88 + 0.2 * m ) );
					const tip = ss( 0.8, 1, ww ) * 0.7 * uu;
					col = [ mix( col[ 0 ], mix( col[ 0 ], 1, 0.5 ), tip ), mix( col[ 1 ], mix( col[ 1 ], 0.8, 0.5 ), tip ), mix( col[ 2 ], mix( col[ 2 ], 0.66, 0.5 ), tip ) ].map( ( v ) => v * 0.85 );
					emi = col.map( ( v ) => v * mix( 0.05, 0.14, uu ) * 2.2 );
					if ( N[ 0 ] * ( eye[ 0 ] - wp[ 0 ] ) + N[ 1 ] * ( eye[ 1 ] - wp[ 1 ] ) + N[ 2 ] * ( eye[ 2 ] - wp[ 2 ] ) < 0 ) N = [ - N[ 0 ], - N[ 1 ], - N[ 2 ] ];

				}
				P[ k ] = wp;
				C[ k ] = shade( col, wp, N, soft, emi );

			}
			for ( let t = 0; t < b.idx.length; t += 3 ) tri( P[ b.idx[ t ] ], P[ b.idx[ t + 1 ] ], P[ b.idx[ t + 2 ] ], C[ b.idx[ t ] ], C[ b.idx[ t + 1 ] ], C[ b.idx[ t + 2 ] ] );

		}

	}
	// a manta and a few fish, posed by hand (MarineLife.js places and animates them in the vertex stage)
	if ( manta ) {

		const m = buildManta(), size = 3, Pm = [], Cm = [];
		for ( let k = 0; k < m.pos.length / 3; k ++ ) {

			const au = Math.abs( m.uv[ k * 2 ] ), flap = 0.36 * Math.pow( au, 1.6 ) * Math.sin( 1.2 - au * 1.2 );
			const p = [ manta[ 0 ] + m.pos[ k * 3 ] * size, manta[ 1 ] + ( m.pos[ k * 3 + 1 ] + flap ) * size, manta[ 2 ] + m.pos[ k * 3 + 2 ] * size ];
			let n = [ m.nor[ k * 3 ], m.nor[ k * 3 + 1 ], m.nor[ k * 3 + 2 ] ];
			const top = ss( - 0.2, 0.25, n[ 1 ] );
			const alb = [ mix( 0.6, 0.045, top ), mix( 0.65, 0.07, top ), mix( 0.68, 0.11, top ) ];
			if ( n[ 0 ] * ( eye[ 0 ] - p[ 0 ] ) + n[ 1 ] * ( eye[ 1 ] - p[ 1 ] ) + n[ 2 ] * ( eye[ 2 ] - p[ 2 ] ) < 0 ) n = n.map( ( v ) => - v );
			Pm.push( p ); Cm.push( shade( alb, p, n, false, [ 0, 0, 0 ] ) );

		}
		for ( let t = 0; t < m.idx.length; t += 3 ) tri( Pm[ m.idx[ t ] ], Pm[ m.idx[ t + 1 ] ], Pm[ m.idx[ t + 2 ] ], Cm[ m.idx[ t ] ], Cm[ m.idx[ t + 1 ] ], Cm[ m.idx[ t + 2 ] ] );
		const fish = buildFish();
		for ( let i = 0; i < 40; i ++ ) {

			const a = i * 2.399, c = [ manta[ 0 ] - 9 + Math.cos( a ) * ( 2 + i * 0.09 ), manta[ 1 ] - 5 + Math.sin( i * 1.7 ) * 1.2, manta[ 2 ] + 4 + Math.sin( a ) * ( 2 + i * 0.07 ) ], Pf = [], Cf = [];
			for ( let k = 0; k < fish.pos.length / 3; k ++ ) {

				const p = [ c[ 0 ] + fish.pos[ k * 3 + 2 ] * 0.34, c[ 1 ] + fish.pos[ k * 3 + 1 ] * 0.34, c[ 2 ] + fish.pos[ k * 3 ] * 0.34 ];
				const back = ss( - 0.05, 0.2, fish.pos[ k * 3 + 1 ] );
				Pf.push( p ); Cf.push( shade( [ mix( 0.95, 0.7, back ), mix( 0.8, 0.45, back ), mix( 0.15, 0.04, back ) ], p, [ 0, 0.6, 0.8 ], true, [ 0, 0, 0 ] ) );

			}
			for ( let t = 0; t < fish.idx.length; t += 3 ) tri( Pf[ fish.idx[ t ] ], Pf[ fish.idx[ t + 1 ] ], Pf[ fish.idx[ t + 2 ] ], Cf[ fish.idx[ t ] ], Cf[ fish.idx[ t + 1 ] ], Cf[ fish.idx[ t + 2 ] ] );

		}

	}
	const out = Buffer.alloc( W * H * 3 );
	for ( let i = 0; i < W * H * 3; i ++ ) out[ i ] = Math.round( 255 * Math.pow( 1 - Math.exp( - color[ i ] * 1.9 ), 1 / 2.2 ) );
	writeFileSync( file, png( W, H, out ) );
	console.log( file, '| instances', instances, '| triangles rasterised', drawn );

}

const prefix = process.argv[ 2 ] || 'marine-preview';
// in a kelp forest on the shelf, 18 m down, looking along it
render( [ 96, - 15.5, 4 ], [ 130, - 13, - 14 ], prefix + '-forest.png', { manta: [ 116, - 9, - 6 ] } );
// over a reef in the shallows, 4 m down
render( [ 12, - 3.6, 6 ], [ 26, - 6.4, - 4 ], prefix + '-reef.png' );
// from the forest floor, looking up through the crowns
render( [ 104, - 19.5, 10 ], [ 108, - 4, 4 ], prefix + '-up.png' );
