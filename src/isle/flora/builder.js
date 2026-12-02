// Flora geometry builder — tree2's GB (src/forest/builder.ts), ported line for line to this engine.
//
// Every plant of the tree2 library is assembled from the same five primitives: tubes (trunks, roots, stems),
// alpha-tested cards (leaf clusters, needle sprays, Spanish moss), ribbons (palm / fern fronds, banana leaves,
// blades), lumpy blobs (coconuts, fruit, rocks) and fans (lily pads, petals, bracket fungi). The engine's
// Vector3 / Color are three.js-compatible (Color('#hex') converts sRGB to linear exactly like three r170 with
// colour management), so the generators in species.js run unchanged and produce the very same meshes.
//
// Per vertex: position, normal (the *lighting* normal — canopy cards carry puffy blob normals), uv (atlas
// coordinates, or -1 for untextured parts), colour (linear RGB) and data = (wind sway in metres, flutter,
// foliage flag, ambient occlusion).
import { Vector3, Color } from '../engine/index.js';

export const V = ( x = 0, y = 0, z = 0 ) => new Vector3( x, y, z );
export const C = ( hex ) => new Color( hex );
export const mixc = ( a, b, t ) => a.clone().lerp( b, Math.max( 0, Math.min( 1, t ) ) );
const UP = V( 0, 1, 0 );
const TAU = Math.PI * 2;

export function randUnit( r ) {

	const y = r() * 2 - 1;
	const a = r() * TAU;
	const s = Math.sqrt( 1 - y * y );
	return V( Math.cos( a ) * s, y, Math.sin( a ) * s );

}

export class GB {

	constructor() {

		this.p = [];
		this.n = [];
		this.c = [];
		this.u = [];
		this.d = [];
		this.idx = [];
		// wind sway in metres as a function of height
		this.swayFn = () => 0;

	}

	get count() {

		return this.p.length / 3;

	}

	vert( pos, nor, col, flut = 0, fol = 0, ao = 1, u = - 1, v = - 1, sway = 0 ) {

		const i = this.p.length / 3;
		this.p.push( pos.x, pos.y, pos.z );
		this.n.push( nor.x, nor.y, nor.z );
		this.c.push( col.r, col.g, col.b );
		this.u.push( u, v );
		this.d.push( this.swayFn( pos.y ) + sway, flut, fol, ao );
		return i;

	}

	/** Generalised cylinder along a path with per-angle radius (buttresses, flutes, knots). */
	tube( pts, rad, sides, color, o = {} ) {

		const n = pts.length;
		const base = this.count;
		const bx = V( 1, 0, 0 );
		const tan = V();
		const bz = V();
		const nn = V();
		const pp = V();
		for ( let k = 0; k < n; k ++ ) {

			const t = k / ( n - 1 );
			tan.copy( pts[ Math.min( n - 1, k + 1 ) ] ).sub( pts[ Math.max( 0, k - 1 ) ] ).normalize();
			if ( k === 0 && Math.abs( tan.x ) > 0.9 ) bx.set( 0, 0, 1 );
			bx.addScaledVector( tan, - bx.dot( tan ) ).normalize();
			bz.crossVectors( tan, bx );
			const ao = o.ao ? o.ao( t ) : 1;
			for ( let s = 0; s < sides; s ++ ) {

				const a = ( s / sides ) * TAU;
				const r = rad( t, a );
				nn.copy( bx ).multiplyScalar( Math.cos( a ) ).addScaledVector( bz, Math.sin( a ) );
				pp.copy( pts[ k ] ).addScaledVector( nn, r );
				this.vert( pp, nn, color( t, a ), o.flut ?? 0, o.fol ?? 0, ao );

			}

		}

		for ( let k = 0; k < n - 1; k ++ ) {

			for ( let s = 0; s < sides; s ++ ) {

				const a = base + k * sides + s;
				const b = base + k * sides + ( ( s + 1 ) % sides );
				this.idx.push( a, b, b + sides, a, b + sides, a + sides );

			}

		}

		if ( o.cap ) {

			const cc = this.vert( pts[ n - 1 ], tan, o.capColor ?? color( 1, 0 ), o.flut ?? 0, o.fol ?? 0, 1 );
			const ring = base + ( n - 1 ) * sides;
			for ( let s = 0; s < sides; s ++ ) this.idx.push( ring + s, ring + ( ( s + 1 ) % sides ), cc );

		}

	}

	/** Alpha-tested quad. `normal` is the *lighting* normal (canopy direction), not the plane normal. */
	card( center, right, up, normal, cell, col, o = {}, colTop ) {

		const [ u0, v0, u1, v1 ] = cell;
		const round = o.round ?? 0.35;
		const rl = right.length() || 1;
		const ul = up.length() || 1;
		const corners = [
			[ - 1, - 1, u0, v0 ],
			[ 1, - 1, u1, v0 ],
			[ 1, 1, u1, v1 ],
			[ - 1, 1, u0, v1 ],
		];
		const base = this.count;
		const pp = V();
		const nn = V();
		for ( const [ sx, sy, cu, cv ] of corners ) {

			pp.copy( center ).addScaledVector( right, sx ).addScaledVector( up, sy );
			nn.copy( normal )
				.addScaledVector( right, ( sx * round ) / rl )
				.addScaledVector( up, ( sy * round ) / ul )
				.normalize();
			const top = sy > 0;
			this.vert(
				pp,
				nn,
				top && colTop ? colTop : col,
				o.flut ?? 0,
				o.fol ?? 1,
				top ? ( o.ao ?? 1 ) : ( o.aoBottom ?? o.ao ?? 1 ),
				cu,
				cv,
				top ? ( o.swayTop ?? 0 ) : ( o.swayBottom ?? 0 ),
			);

		}

		this.idx.push( base, base + 1, base + 2, base, base + 2, base + 3 );

	}

	/** Fluffy canopy: randomly oriented leaf cards on an ellipsoid, lit with puffy blob normals (tree1 look). */
	canopy( center, radii, count, size, cell, r, color, canopyCenter, flut = 0.05 ) {

		const pos = V();
		const nn = V();
		for ( let i = 0; i < count; i ++ ) {

			const dir = randUnit( r );
			if ( dir.y < - 0.45 ) dir.y = - dir.y * 0.6;
			dir.normalize();
			const k = 0.62 + 0.38 * r();
			pos.set( center.x + dir.x * radii.x * k, center.y + dir.y * radii.y * k, center.z + dir.z * radii.z * k );
			const pn = randUnit( r ).addScaledVector( dir, 0.35 ).normalize();
			const right = V().crossVectors( pn, Math.abs( pn.y ) > 0.9 ? V( 1, 0, 0 ) : UP ).normalize();
			const up = V().crossVectors( right, pn ).normalize();
			const roll = r() * TAU;
			const rr2 = right.clone().multiplyScalar( Math.cos( roll ) ).addScaledVector( up, Math.sin( roll ) );
			const uu = V().crossVectors( pn, rr2 );
			const s = size * ( 0.8 + 0.45 * r() );
			nn.copy( pos ).sub( canopyCenter ).normalize().multiplyScalar( 0.8 ).addScaledVector( dir, 0.6 );
			nn.y += 0.25;
			nn.normalize();
			const ao = 0.5 + 0.5 * Math.min( 1, 0.35 + 0.65 * k ) * ( 0.72 + 0.28 * Math.max( 0, dir.y + 0.5 ) );
			this.card( pos, rr2.multiplyScalar( s ), uu.multiplyScalar( s ), nn, cell, color( dir.y, r ), { flut, fol: 1, ao, round: 0.3 } );

		}

	}

	/** Ribbon along a path: palm/fern fronds (textured) or banana leaves and blades (solid). */
	strip( pts, width, sideHint, o ) {

		const n = pts.length;
		const base = this.count;
		const tan = V();
		const s = V();
		const nrm = V();
		const pp = V();
		const nn = V();
		const cell = o.cell;
		const cols = o.fold !== undefined ? 3 : 2;
		for ( let k = 0; k < n; k ++ ) {

			const t = k / ( n - 1 );
			tan.copy( pts[ Math.min( n - 1, k + 1 ) ] ).sub( pts[ Math.max( 0, k - 1 ) ] ).normalize();
			s.copy( sideHint ).addScaledVector( tan, - sideHint.dot( tan ) ).normalize();
			nrm.crossVectors( s, tan );
			if ( nrm.y < 0 ) nrm.negate();
			const w = width( t );
			const fl = o.flut ? o.flut( t ) : 0;
			const ao = o.ao ? o.ao( t ) : 1;
			const sw = o.sway ? o.sway( t ) : 0;
			for ( let q = 0; q < cols; q ++ ) {

				const e = cols === 3 ? q - 1 : q * 2 - 1; // -1, 0, 1
				pp.copy( pts[ k ] ).addScaledVector( s, e * w );
				if ( cols === 3 && e !== 0 ) pp.addScaledVector( nrm, o.fold * w );
				nn.copy( nrm ).addScaledVector( s, e * 0.45 ).addScaledVector( UP, 0.5 ).normalize();
				const uu = cell ? cell[ 0 ] + ( cell[ 2 ] - cell[ 0 ] ) * ( e * 0.5 + 0.5 ) : - 1;
				const vv = cell ? cell[ 1 ] + ( cell[ 3 ] - cell[ 1 ] ) * t : - 1;
				this.vert( pp, nn, o.color( t, Math.abs( e ) ), fl * ( 0.6 + 0.4 * Math.abs( e ) ), o.fol ?? 1, ao, uu, vv, sw );

			}

		}

		for ( let k = 0; k < n - 1; k ++ ) {

			for ( let q = 0; q < cols - 1; q ++ ) {

				const a = base + k * cols + q;
				this.idx.push( a, a + 1, a + cols + 1, a, a + cols + 1, a + cols );

			}

		}

	}

	/** Lumpy low-poly ellipsoid: rocks, coconuts, fruit, buds. */
	blob( center, radii, rings, segs, color, r, lump = 0, fol = 0 ) {

		const base = this.count;
		const nn = V();
		const pp = V();
		for ( let j = 0; j <= rings; j ++ ) {

			const ph = ( j / rings ) * Math.PI;
			for ( let i = 0; i < segs; i ++ ) {

				const th = ( i / segs ) * TAU;
				nn.set( Math.sin( ph ) * Math.cos( th ), Math.cos( ph ), Math.sin( ph ) * Math.sin( th ) );
				const k = 1 + ( r && j > 0 && j < rings ? ( r() - 0.5 ) * lump : 0 );
				pp.set( center.x + nn.x * radii.x * k, center.y + nn.y * radii.y * k, center.z + nn.z * radii.z * k );
				this.vert( pp, nn, color( nn.y ), 0, fol, 0.75 + 0.25 * Math.max( 0, nn.y ) );

			}

		}

		for ( let j = 0; j < rings; j ++ ) {

			for ( let i = 0; i < segs; i ++ ) {

				const a = base + j * segs + i;
				const b = base + j * segs + ( ( i + 1 ) % segs );
				this.idx.push( a, b, b + segs, a, b + segs, a + segs );

			}

		}

	}

	/** Flat disc / fan with optional notch (lily pads, petals, bracket fungi). */
	fan( center, ax, az, segs, arc, start, cIn, cOut, fol = 1, flut = 0 ) {

		const nrm = V().crossVectors( az, ax ).normalize();
		if ( nrm.y < 0 ) nrm.negate();
		const base = this.count;
		this.vert( center, nrm, cIn, flut, fol, 1 );
		const pp = V();
		for ( let i = 0; i <= segs; i ++ ) {

			const a = start + ( i / segs ) * arc;
			pp.copy( center ).addScaledVector( ax, Math.cos( a ) ).addScaledVector( az, Math.sin( a ) );
			this.vert( pp, nrm, cOut, flut, fol, 1 );
			if ( i > 0 ) this.idx.push( base, base + i, base + i + 1 );

		}

	}

	/** Packed typed arrays for the engine (tree2 built a THREE.BufferGeometry here). */
	build() {

		const count = this.count;
		return {
			count,
			pos: new Float32Array( this.p ),
			nor: new Float32Array( this.n ),
			uv: new Float32Array( this.u ),
			col: new Float32Array( this.c ),
			data: new Float32Array( this.d ),
			idx: count > 65535 ? new Uint32Array( this.idx ) : new Uint16Array( this.idx ),
		};

	}

}
