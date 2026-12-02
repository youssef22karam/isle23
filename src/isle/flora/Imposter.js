// Cross-plane imposters for the far band of the distance LOD (Flora.js).
//
// Every plant variant gets a flat stand-in for the far half of its range: two vertical planes crossing at its
// trunk (plus, for canopy plants and shrubs, one horizontal plane through the canopy, so a forest seen from a hill
// is not a field of thin cards; lily pads get the horizontal plane only). Each plane shows the plant as seen
// straight through it, baked at load time from the plant's own FULL-DETAIL model with a small CPU rasteriser:
//
//   colour atlas   rgb = sqrt( albedo ) (vertex colour x leaf tone x the material's wood / foliage albedo), a = coverage
//   normal atlas   rg  = the model's lighting normal (octahedral), b = ambient occlusion, a = foliage share
//
// So an imposter is lit by the same normals (tree2's puffy canopy normals included), the same albedo and the same
// foliage translucency as the 3D model it replaces - from where you stand the forest looks identical, at 2-6
// triangles a plant instead of hundreds. The planes carry the model's wind sway by height, so they move with it.
//
// UVs of imposter vertices are offset by +2 (u >= 1.5 means "imposter") so the one plant material tells them apart.
import { Texture } from '../engine/webgpu.js';
import { generateMipmaps } from '../engine/gpu/Mipmaps.js';
import { floraAtlasPixels } from './atlas.js';

const WOOD = 0.8, FOL = 0.36; // FloraParams.woodAlbedo / folAlbedo (baked into the colour atlas)
const PAD = 3; // texel gutter round every tile (keeps the mips from bleeding between tiles)
const ALPHA_CUT = 0.34; // leaf-card coverage kept (the material's far coverage boost included)

// ------------------------------------------------------------------------------------------- rasteriser

// One view of one model into a tile: proj( i ) -> [ px, py, depth ] (bigger depth = nearer the viewer)
function rasterTile( built, tw, th, proj, atlas ) {

	const n = tw * th;
	const depth = new Float32Array( n ).fill( - Infinity );
	const col = new Float32Array( n * 3 ), nor = new Float32Array( n * 3 ), ext = new Float32Array( n * 2 );
	const P = built.pos, N = built.nor, C = built.col, U = built.uv, D = built.data, I = built.idx;
	const vc = built.count, sp = new Float32Array( vc * 3 );
	for ( let i = 0; i < vc; i ++ ) {

		const p = proj( P[ i * 3 ], P[ i * 3 + 1 ], P[ i * 3 + 2 ] );
		sp[ i * 3 ] = p[ 0 ]; sp[ i * 3 + 1 ] = p[ 1 ]; sp[ i * 3 + 2 ] = p[ 2 ];

	}
	const AP = atlas.px, AW = atlas.W;
	for ( let t = 0; t < I.length; t += 3 ) {

		const a = I[ t ], b = I[ t + 1 ], c = I[ t + 2 ];
		const ax = sp[ a * 3 ], ay = sp[ a * 3 + 1 ], bx = sp[ b * 3 ], by = sp[ b * 3 + 1 ], cx = sp[ c * 3 ], cy = sp[ c * 3 + 1 ];
		const area = ( bx - ax ) * ( cy - ay ) - ( by - ay ) * ( cx - ax );
		if ( Math.abs( area ) < 1e-6 ) continue;
		const x0 = Math.max( 0, Math.floor( Math.min( ax, bx, cx ) ) ), x1 = Math.min( tw - 1, Math.ceil( Math.max( ax, bx, cx ) ) );
		const y0 = Math.max( 0, Math.floor( Math.min( ay, by, cy ) ) ), y1 = Math.min( th - 1, Math.ceil( Math.max( ay, by, cy ) ) );
		if ( x0 > x1 || y0 > y1 ) continue;
		const inv = 1 / area;
		const textured = U[ a * 2 ] >= 0;
		for ( let y = y0; y <= y1; y ++ ) {

			const py = y + 0.5;
			for ( let x = x0; x <= x1; x ++ ) {

				const px = x + 0.5;
				const w0 = ( ( bx - px ) * ( cy - py ) - ( by - py ) * ( cx - px ) ) * inv;
				const w1 = ( ( cx - px ) * ( ay - py ) - ( cy - py ) * ( ax - px ) ) * inv;
				const w2 = 1 - w0 - w1;
				if ( w0 < - 1e-4 || w1 < - 1e-4 || w2 < - 1e-4 ) continue;
				const z = w0 * sp[ a * 3 + 2 ] + w1 * sp[ b * 3 + 2 ] + w2 * sp[ c * 3 + 2 ];
				const k = y * tw + x;
				if ( z <= depth[ k ] ) continue;
				let tone = 1;
				if ( textured ) {

					const u = w0 * U[ a * 2 ] + w1 * U[ b * 2 ] + w2 * U[ c * 2 ];
					const v = w0 * U[ a * 2 + 1 ] + w1 * U[ b * 2 + 1 ] + w2 * U[ c * 2 + 1 ];
					const tx = Math.min( AW - 1, Math.max( 0, ( Math.min( 1, Math.max( 0, u ) ) * AW ) | 0 ) );
					const ty = Math.min( AW - 1, Math.max( 0, ( ( 1 - Math.min( 1, Math.max( 0, v ) ) ) * AW ) | 0 ) );
					const o = ( ty * AW + tx ) * 4;
					if ( AP[ o + 3 ] / 255 < ALPHA_CUT ) continue;
					tone = 0.62 + 0.48 * ( AP[ o ] / 255 );

				}
				depth[ k ] = z;
				const fol = w0 * D[ a * 4 + 2 ] + w1 * D[ b * 4 + 2 ] + w2 * D[ c * 4 + 2 ];
				const ao = w0 * D[ a * 4 + 3 ] + w1 * D[ b * 4 + 3 ] + w2 * D[ c * 4 + 3 ];
				const f = tone * ( WOOD + ( FOL - WOOD ) * fol );
				for ( let j = 0; j < 3; j ++ ) {

					col[ k * 3 + j ] = ( w0 * C[ a * 3 + j ] + w1 * C[ b * 3 + j ] + w2 * C[ c * 3 + j ] ) * f;
					nor[ k * 3 + j ] = w0 * N[ a * 3 + j ] + w1 * N[ b * 3 + j ] + w2 * N[ c * 3 + j ];

				}
				ext[ k * 2 ] = ao;
				ext[ k * 2 + 1 ] = fol;

			}

		}

	}
	return { depth, col, nor, ext };

}

// octahedral normal encoding into [0, 1]^2
function octEncode( x, y, z ) {

	const l = Math.abs( x ) + Math.abs( y ) + Math.abs( z ) || 1;
	let u = x / l, v = z / l;
	if ( y < 0 ) {

		const ou = u, ov = v;
		u = ( 1 - Math.abs( ov ) ) * ( ou >= 0 ? 1 : - 1 );
		v = ( 1 - Math.abs( ou ) ) * ( ov >= 0 ? 1 : - 1 );

	}
	return [ u * 0.5 + 0.5, v * 0.5 + 0.5 ];

}

// ------------------------------------------------------------------------------------------- packing

function shelfPack( tiles, W ) {

	const order = tiles.map( ( t, i ) => i ).sort( ( a, b ) => tiles[ b ].h - tiles[ a ].h );
	let x = 0, y = 0, rowH = 0;
	for ( const i of order ) {

		const t = tiles[ i ], w = t.w + PAD * 2, h = t.h + PAD * 2;
		if ( x + w > W ) { x = 0; y += rowH; rowH = 0; }
		t.x = x + PAD; t.y = y + PAD;
		x += w;
		rowH = Math.max( rowH, h );

	}
	return y + rowH;

}

// ------------------------------------------------------------------------------------------- the bake

// entries: [ { key, built (the full-detail model), mode: 'cross' | 'cross3' | 'flat', big (canopy tree) } ]
// returns { color: Texture, normal: Texture, geoms: { key: built-like imposter geometry } }
export function bakeImposters( entries, { maxSize = 2048, scale = 1 } = {} ) {

	const atlas = floraAtlasPixels();
	const views = [];
	for ( const e of entries ) {

		const P = e.built.pos;
		let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = - Infinity, y1 = - Infinity, z1 = - Infinity;
		for ( let i = 0; i < P.length; i += 3 ) {

			x0 = Math.min( x0, P[ i ] ); x1 = Math.max( x1, P[ i ] );
			y0 = Math.min( y0, P[ i + 1 ] ); y1 = Math.max( y1, P[ i + 1 ] );
			z0 = Math.min( z0, P[ i + 2 ] ); z1 = Math.max( z1, P[ i + 2 ] );

		}
		// the planes cross at the root: make the box symmetric about it so both halves of a plane fit
		const bx = Math.max( Math.abs( x0 ), Math.abs( x1 ) ) + 0.02, bz = Math.max( Math.abs( z0 ), Math.abs( z1 ) ) + 0.02;
		e.box = { x0: - bx, x1: bx, y0: y0 - 0.02, y1: y1 + 0.02, z0: - bz, z1: bz };
		const S = ( e.big ? 256 : 128 ) * scale, St = ( e.big ? 160 : 112 ) * scale;
		const dims = ( w, h, s ) => {

			const m = Math.max( w, h );
			return [ Math.max( 8, Math.round( s * w / m ) ), Math.max( 8, Math.round( s * h / m ) ) ];

		};
		const H = e.box.y1 - e.box.y0;
		if ( e.mode !== 'flat' ) {

			const [ wf, hf ] = dims( 2 * bx, H, S );
			views.push( { e, kind: 'front', w: wf, h: hf } );
			const [ ws, hs ] = dims( 2 * bz, H, S );
			views.push( { e, kind: 'side', w: ws, h: hs } );

		}
		if ( e.mode !== 'cross' ) {

			const [ wt, ht ] = dims( 2 * bx, 2 * bz, e.mode === 'flat' ? S : St );
			views.push( { e, kind: 'top', w: wt, h: ht } );

		}

	}
	// fit the tiles into the atlas (shrinking them all a little until they do)
	let W = maxSize, used = shelfPack( views, W );
	for ( let guard = 0; used > W && guard < 12; guard ++ ) {

		for ( const v of views ) { v.w = Math.max( 8, Math.floor( v.w * 0.88 ) ); v.h = Math.max( 8, Math.floor( v.h * 0.88 ) ); }
		used = shelfPack( views, W );

	}
	let AH = 64;
	while ( AH < used ) AH *= 2;
	AH = Math.min( AH, W );
	const colPx = new Uint8Array( W * AH * 4 ), norPx = new Uint8Array( W * AH * 4 );
	const filled = new Uint8Array( W * AH );

	for ( const v of views ) {

		const b = v.e.box, tw = v.w, th = v.h;
		let proj;
		if ( v.kind === 'front' ) proj = ( x, y, z ) => [ ( x - b.x0 ) / ( b.x1 - b.x0 ) * tw, ( b.y1 - y ) / ( b.y1 - b.y0 ) * th, z ];
		else if ( v.kind === 'side' ) proj = ( x, y, z ) => [ ( z - b.z0 ) / ( b.z1 - b.z0 ) * tw, ( b.y1 - y ) / ( b.y1 - b.y0 ) * th, x ];
		else proj = ( x, y, z ) => [ ( x - b.x0 ) / ( b.x1 - b.x0 ) * tw, ( z - b.z0 ) / ( b.z1 - b.z0 ) * th, y ];
		const r = rasterTile( v.e.built, tw, th, proj, atlas );
		let hSum = 0, hN = 0;
		for ( let y = 0; y < th; y ++ ) {

			for ( let x = 0; x < tw; x ++ ) {

				const k = y * tw + x;
				if ( r.depth[ k ] === - Infinity ) continue;
				const o = ( ( v.y + y ) * W + v.x + x ), o4 = o * 4;
				filled[ o ] = 1;
				for ( let j = 0; j < 3; j ++ ) colPx[ o4 + j ] = Math.round( Math.sqrt( Math.max( 0, Math.min( 1, r.col[ k * 3 + j ] ) ) ) * 255 );
				colPx[ o4 + 3 ] = 255;
				const nx = r.nor[ k * 3 ], ny = r.nor[ k * 3 + 1 ], nz = r.nor[ k * 3 + 2 ];
				const [ eu, ev ] = octEncode( nx, ny, nz );
				norPx[ o4 ] = Math.round( eu * 255 );
				norPx[ o4 + 1 ] = Math.round( ev * 255 );
				norPx[ o4 + 2 ] = Math.round( Math.max( 0, Math.min( 1, r.ext[ k * 2 ] ) ) * 255 );
				norPx[ o4 + 3 ] = Math.round( Math.max( 0, Math.min( 1, r.ext[ k * 2 + 1 ] ) ) * 255 );
				if ( v.kind === 'top' ) { hSum += r.depth[ k ]; hN ++; }

			}

		}
		if ( v.kind === 'top' ) v.e.topY = hN ? hSum / hN : ( b.y0 + b.y1 ) * 0.5;

	}
	for ( const v of views ) dilate( colPx, norPx, filled, W, v.x - PAD, v.y - PAD, v.x + v.w + PAD, v.y + v.h + PAD, 5 );

	const color = new Texture( { width: W, height: AH, format: 'rgba8unorm', mips: true, label: 'floraImposterColor' } );
	color.upload( colPx );
	generateMipmaps( color );
	const normal = new Texture( { width: W, height: AH, format: 'rgba8unorm', mips: true, label: 'floraImposterNormal' } );
	normal.upload( norPx );
	generateMipmaps( normal );

	const geoms = {};
	for ( const e of entries ) geoms[ e.key ] = imposterGeometry( e, views.filter( ( v ) => v.e === e ), W, AH );
	return { color, normal, geoms, width: W, height: AH };

}

// spread the colour of the covered texels into the empty ones next to them (alpha stays 0): the mips then
// average leaf colour with leaf colour instead of with black
function dilate( colPx, norPx, filled, W, X0, Y0, X1, Y1, passes ) {

	const H = filled.length / W;
	X0 = Math.max( 0, X0 ); Y0 = Math.max( 0, Y0 ); X1 = Math.min( W, X1 ); Y1 = Math.min( H, Y1 );
	const lw = X1 - X0, lh = Y1 - Y0;
	if ( lw <= 0 || lh <= 0 ) return;
	let cur = new Uint8Array( lw * lh );
	for ( let y = 0; y < lh; y ++ ) for ( let x = 0; x < lw; x ++ ) cur[ y * lw + x ] = filled[ ( y + Y0 ) * W + x + X0 ];
	for ( let p = 0; p < passes; p ++ ) {

		const next = cur.slice();
		let grew = false;
		for ( let y = 0; y < lh; y ++ ) {

			for ( let x = 0; x < lw; x ++ ) {

				if ( cur[ y * lw + x ] ) continue;
				let n = 0, r = 0, g = 0, b = 0, nr = 0, ng = 0, nb = 0, na = 0;
				for ( let dy = - 1; dy <= 1; dy ++ ) {

					const yy = y + dy;
					if ( yy < 0 || yy >= lh ) continue;
					for ( let dx = - 1; dx <= 1; dx ++ ) {

						const xx = x + dx;
						if ( xx < 0 || xx >= lw || ! cur[ yy * lw + xx ] ) continue;
						const q = ( ( yy + Y0 ) * W + xx + X0 ) * 4;
						r += colPx[ q ]; g += colPx[ q + 1 ]; b += colPx[ q + 2 ];
						nr += norPx[ q ]; ng += norPx[ q + 1 ]; nb += norPx[ q + 2 ]; na += norPx[ q + 3 ];
						n ++;

					}

				}
				if ( ! n ) continue;
				const q = ( ( y + Y0 ) * W + x + X0 ) * 4;
				colPx[ q ] = r / n; colPx[ q + 1 ] = g / n; colPx[ q + 2 ] = b / n; colPx[ q + 3 ] = 0;
				norPx[ q ] = nr / n; norPx[ q + 1 ] = ng / n; norPx[ q + 2 ] = nb / n; norPx[ q + 3 ] = na / n;
				next[ y * lw + x ] = 1;
				grew = true;

			}

		}
		cur = next;
		if ( ! grew ) break;

	}

}

// the wind sway of the model by height (metres at full wind), sampled into a few bins
function swayProfile( built, y0, y1 ) {

	const B = 8, sum = new Float32Array( B ), cnt = new Float32Array( B );
	const P = built.pos, D = built.data;
	for ( let i = 0; i < built.count; i ++ ) {

		const t = Math.min( B - 1, Math.max( 0, Math.floor( ( P[ i * 3 + 1 ] - y0 ) / ( y1 - y0 ) * B ) ) );
		sum[ t ] += D[ i * 4 ]; cnt[ t ] ++;

	}
	let last = 0;
	const prof = [];
	for ( let t = 0; t < B; t ++ ) { if ( cnt[ t ] ) last = sum[ t ] / cnt[ t ]; prof.push( last ); }
	return ( y ) => prof[ Math.min( B - 1, Math.max( 0, Math.floor( ( y - y0 ) / ( y1 - y0 ) * B ) ) ) ];

}

function imposterGeometry( e, views, W, H ) {

	const b = e.box, built = e.built;
	const sway = swayProfile( built, b.y0, b.y1 );
	let folAvg = 0;
	for ( let i = 0; i < built.count; i ++ ) folAvg += built.data[ i * 4 + 2 ];
	folAvg /= Math.max( 1, built.count );
	const pos = [], nor = [], uv = [], col = [], data = [], idx = [];
	const quad = ( corners, normal, v ) => {

		// corners: 4 x [ x, y, z, tu, tv ] in tile-relative [0, 1] coordinates (tv down)
		const base = pos.length / 3;
		for ( const c of corners ) {

			pos.push( c[ 0 ], c[ 1 ], c[ 2 ] );
			nor.push( normal[ 0 ], normal[ 1 ], normal[ 2 ] );
			uv.push( 2 + ( v.x + c[ 3 ] * v.w ) / W, 2 + ( v.y + c[ 4 ] * v.h ) / H );
			col.push( 1, 1, 1 );
			data.push( sway( c[ 1 ] ), 0, folAvg, 1 );

		}
		idx.push( base, base + 1, base + 2, base, base + 2, base + 3 );

	};
	for ( const v of views ) {

		if ( v.kind === 'front' ) {

			quad( [
				[ b.x0, b.y0, 0, 0, 1 ], [ b.x1, b.y0, 0, 1, 1 ], [ b.x1, b.y1, 0, 1, 0 ], [ b.x0, b.y1, 0, 0, 0 ],
			], [ 0, 0, 1 ], v );

		} else if ( v.kind === 'side' ) {

			quad( [
				[ 0, b.y0, b.z0, 0, 1 ], [ 0, b.y0, b.z1, 1, 1 ], [ 0, b.y1, b.z1, 1, 0 ], [ 0, b.y1, b.z0, 0, 0 ],
			], [ 1, 0, 0 ], v );

		} else {

			const y = e.topY ?? ( b.y0 + b.y1 ) * 0.5;
			quad( [
				[ b.x0, y, b.z0, 0, 0 ], [ b.x1, y, b.z0, 1, 0 ], [ b.x1, y, b.z1, 1, 1 ], [ b.x0, y, b.z1, 0, 1 ],
			], [ 0, 1, 0 ], v );

		}

	}
	return {
		count: pos.length / 3,
		pos: new Float32Array( pos ), nor: new Float32Array( nor ), uv: new Float32Array( uv ),
		col: new Float32Array( col ), data: new Float32Array( data ), idx: new Uint16Array( idx ),
	};

}
