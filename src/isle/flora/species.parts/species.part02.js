		g.strip( pts, ( t ) => ( lod >= 2 ? 0.06 : 0.04 ) * ( 1 - 0.5 * t ) + 0.008, sd, { color: ( t ) => mixc( cA, cB, t ), flut: ( t ) => 0.03 * t, ao: ( t ) => 0.55 + 0.45 * t } );
		const nl = lod >= 2 ? 0 : lod === 1 ? 1 : 2;
		for ( let k = 0; k < nl; k ++ ) {

			const a2 = r() * TAU;
			g.strip( path( pts[ 1 + k ], polar( a2, rr( r, 0.85, 1.3 ) ), rr( r, 0.9, 1.5 ), 2, - 0.5 ), ( t ) => 0.055 * ( 1 - t ) + 0.006, sideOf( a2 ), {
				color: ( t ) => mixc( cA, cB, t * 0.8 ),
				flut: ( t ) => 0.05 * t,
				ao: ( t ) => 0.65 + 0.35 * t,
			} );

		}
		const top = pts[ pts.length - 1 ];
		if ( lod >= 2 ) {

			if ( i % 2 === 0 ) g.card( V( top.x, top.y - 0.14, top.z ), sd.clone().multiplyScalar( 0.075 ), V( 0, 0.22, 0 ), UP, CELLS.frond, head, { flut: 0.02, ao: 0.9 } );

		} else if ( r() < 0.55 ) g.tube( [ V( top.x, top.y - 0.34, top.z ), top.clone() ], () => 0.05, lod === 1 ? 3 : 5, () => head, { cap: true } );
		else g.card( V( top.x, top.y + 0.2, top.z ), sd.clone().multiplyScalar( 0.15 ), V( 0, 0.32, 0 ), UP, CELLS.frond, plume, { flut: 0.04, ao: 0.95 } );

	}
	return g;

}

/** LILY PAD CLUSTER — deep bayou-green notched floating pads with ghostly pale lotus blooms. */
export function lily( r, lod ) {

	const g = new GB();
	const cIn = C( '#31642b' );
	const cOut = C( '#133d1b' );
	const n = lod >= 2 ? 3 : lod === 1 ? 5 : 9;
	const segs = lod >= 2 ? 5 : lod === 1 ? 7 : 10;
	const spots = [];
	for ( let i = 0; i < n; i ++ ) {

		const a = r() * TAU;
		const d = Math.sqrt( r() ) * 2.2;
		const rad = rr( r, 0.32, 0.64 ) * ( lod >= 2 ? 1.15 : 1 );
		const c = V( Math.cos( a ) * d, 0.035 + i * 0.004, Math.sin( a ) * d );
		spots.push( c );
		g.fan( c, V( rad, 0, 0 ), V( 0, 0, rad ), segs, TAU - 0.55, r() * TAU, cIn, cOut, 1, 0.012 );

	}
	if ( ! lod ) {

		const pW = C( '#dfd8d4' );
		const pP = C( r() < 0.5 ? '#c47a96' : '#c9bcc2' );
		const core = C( '#c7a436' );
		for ( let f = 0; f < 2; f ++ ) {

			const c = spots[ f ].clone().add( V( 0.25, 0.05, 0.1 ) );
			for ( let k = 0; k < 11; k ++ ) {

				const inner = k >= 7;
				const a = ( k / ( inner ? 4 : 7 ) ) * TAU + ( inner ? 0.4 : 0 );
				g.strip( path( c, polar( a, inner ? 1.1 : 0.45 ), inner ? 0.2 : 0.3, 2, 0.25 ), ( t ) => 0.075 * Math.sin( Math.PI * cl( t * 0.9 + 0.08 ) ), sideOf( a ), {
					color: ( t ) => mixc( pW, pP, t ),
					flut: () => 0.012,
				} );

			}
			g.blob( V( c.x, c.y + 0.06, c.z ), V( 0.05, 0.05, 0.05 ), 2, 4, () => core, undefined, 0, 1 );

		}

	}
	return g;

}

/** CYPRESS KNEES — dark wet woody cones rising from the swamp floor. */
export function knees( r, lod ) {

	const g = new GB();
	const cA = C( '#4c3424' );
	const cB = C( '#1d130d' );
	const cT = C( '#6c4e38' );
	const n = lod >= 2 ? 3 : lod === 1 ? 4 : 8;
	for ( let i = 0; i < n; i ++ ) {

		const a = r() * TAU;
		const d = Math.sqrt( r() ) * 1.35;
		const h = rr( r, 0.35, 1.35 );
		const r0 = rr( r, 0.09, 0.16 ) + h * 0.05;
		const x = Math.cos( a ) * d;
		const z = Math.sin( a ) * d;
		const lx = rr( r, - 0.12, 0.12 );
		const lz = rr( r, - 0.12, 0.12 );
		const pts = lod >= 2
			? [ V( x, - 0.6, z ), V( x + lx, h, z + lz ) ]
			: [ V( x, - 0.6, z ), V( x + lx * 0.2, h * 0.35, z + lz * 0.2 ), V( x + lx * 0.6, h * 0.75, z + lz * 0.6 ), V( x + lx, h, z + lz ) ];
		g.tube(
			pts,
			( t, an ) => r0 * ( 1.3 - 1.0 * Math.pow( t, 1.3 ) ) * ( 1 + ( lod ? 0 : 0.08 * Math.sin( an * 3 + i ) ) ),
			lod >= 2 ? 3 : lod === 1 ? 4 : 7,
			( t ) => mixc( cB, mixc( cA, cT, t ), t * 2.2 ),
			{ cap: true, capColor: cT, ao: ( t ) => 0.5 + 0.5 * t },
		);

	}
	return g;

}

/** FALLEN LOG — mossy dark trunk with sprouting ferns and mushrooms. */
export function fallenLog( r, lod ) {

	const g = new GB();
	const L = rr( r, 5, 8.5 );
	const R = rr( r, 0.3, 0.46 );
	const n = lod >= 2 ? 2 : lod === 1 ? 3 : 6;
	const pts = [];
	const ph = r() * TAU;
	for ( let k = 0; k <= n; k ++ ) {

		const t = k / n;
		pts.push( V( ( t - 0.5 ) * L, R * 0.72 + Math.sin( t * 3 + ph ) * 0.06, Math.sin( t * 2.2 + ph ) * 0.35 ) );

	}
	const b1 = C( '#2b1e15' );
	const b2 = C( '#473425' );
	const moss = C( '#2b4d1b' );
	const wood = C( '#967c54' );
	const woodD = C( '#5a442c' );
	const rad = ( t, a ) => R * ( 1 - 0.25 * t ) * ( 1 + ( lod ? 0 : 0.07 * Math.sin( a * 4 + t * 7 ) ) ) * ( 1 + ( 1 - t ) ** 6 * 0.45 );
	g.tube( pts, rad, lod >= 2 ? 4 : lod === 1 ? 6 : 10, ( t, a ) => mixc( mixc( b1, b2, 0.5 + 0.5 * Math.sin( t * 20 + a * 2 ) ), moss, cl( - Math.sin( a ) * 1.7 - 0.25 ) * 0.92 ), {
		cap: true,
		capColor: wood,
		ao: () => 0.85,
	} );
	if ( lod < 2 ) g.fan( pts[ 0 ], V( 0, R * 1.4, 0 ), V( 0, 0, R * 1.4 ), lod ? 5 : 8, TAU, 0, wood, woodD, 0 );
	if ( ! lod ) {

		const fD = C( '#1d581d' );
		const fL = C( '#598c2e' );
		for ( let i = 0; i < 5; i ++ ) {

			const p = pts[ 1 + ( ( r() * ( n - 1 ) ) | 0 ) ].clone();
			p.y += R * 0.7;
			const a = r() * TAU;
			const len = rr( r, 0.7, 1.15 );
			g.strip( path( p, polar( a, rr( r, 0.7, 1.2 ) ), len, 3, - 0.5 ), () => len * 0.2, sideOf( a ), {
				cell: CELLS.frond,
				color: ( t ) => mixc( fD, fL, t ),
				flut: ( t ) => 0.04 * t,
				ao: ( t ) => 0.75 + 0.25 * t,
			} );

		}
		const capC = C( '#b84830' );
		const stemC = C( '#d4c8b2' );
		for ( let i = 0; i < 4; i ++ ) {

			const p = pts[ 1 + ( ( r() * ( n - 1 ) ) | 0 ) ].clone();
			p.y += R * 0.85;
			p.x += rr( r, - 0.4, 0.4 );
			g.tube( [ p.clone(), V( p.x, p.y + 0.14, p.z ) ], () => 0.025, 4, () => stemC );
			g.blob( V( p.x, p.y + 0.16, p.z ), V( 0.1, 0.06, 0.1 ), 2, 6, ( ny ) => ( ny > - 0.2 ? capC : stemC ) );

		}
		const s = pts[ 2 ].clone();
		g.tube( [ s, V( s.x + 0.3, s.y + 1.0, s.z + 0.5 ), V( s.x + 0.5, s.y + 1.5, s.z + 1.0 ) ], ( t ) => 0.09 * ( 1 - t ) + 0.015, 4, () => b2 );

	}
	return g;

}

/** Mossy boulder (bonus set dressing). */
export function rock( r, lod ) {

	const g = new GB();
	const a = C( '#444748' );
	const b = C( '#75766e' );
	const moss = C( '#30541c' );
	const tone = r();
	const col = ( ny ) => mixc( mixc( a, b, tone * 0.6 + ny * 0.4 ), moss, cl( ny * 2.4 - 1.1 ) );
	g.blob( V( 0, 0.22, 0 ), V( 1, 0.62, 0.84 ), lod >= 2 ? 3 : lod === 1 ? 4 : 6, lod >= 2 ? 4 : lod === 1 ? 6 : 9, col, r, 0.38 );
	if ( ! lod ) g.blob( V( 0.85, 0.05, 0.4 ), V( 0.5, 0.36, 0.45 ), 4, 7, col, r, 0.4 );
	return g;

}

/** Wildflower patch (bonus set dressing). */
export function flowers( r, lod, kind = 0 ) {

	const g = new GB();
	g.swayFn = ( y ) => 0.12 * Math.max( 0, y );
	const stem = C( '#376e24' );
	const core = C( '#ffd23e' );
	const petal = C( [ '#fff6e6', '#f04fa0', '#ff9a2a', '#9a6cff' ][ kind % 4 ] );
	const n = lod >= 2 ? 2 : lod === 1 ? 4 : 7;
	for ( let i = 0; i < n; i ++ ) {

		const a = r() * TAU;
		const d = Math.sqrt( r() ) * 0.6;
		const h = rr( r, 0.35, 0.65 );
		const b = V( Math.cos( a ) * d, - 0.05, Math.sin( a ) * d );
		const pts = path( b, polar( r() * TAU, 1.4 ), h, lod >= 2 ? 1 : 2, 0 );
		g.strip( pts, () => 0.018, sideOf( r() * TAU ), { color: () => stem, flut: ( t ) => 0.03 * t } );
		const s = rr( r, 0.08, 0.12 ) * ( lod >= 2 ? 1.2 : 1 );
		g.fan( pts[ pts.length - 1 ], V( s, rr( r, - 0.03, 0.03 ), 0 ), V( 0, rr( r, - 0.03, 0.03 ), s ), lod >= 2 ? 4 : 6, TAU, 0, core, petal, 1, 0.03 );

	}
	return g;

}

// ---- the grass tuft: a handful of tapered, outward-leaning blades
export function tuftGeometry( blades, seed ) {

	const r = mulberry32( seed );
	const pos = new Float32Array( blades * 5 * 3 );
	const idx = new Uint16Array( blades * 9 );
	for ( let b = 0; b < blades; b ++ ) {

		const ca = r() * Math.PI * 2;
		const cd = Math.sqrt( r() ) * 0.8;
		const cx = Math.cos( ca ) * cd;
		const cz = Math.sin( ca ) * cd;
		const wa = r() * Math.PI * 2;
		const hw = rr( r, 0.1, 0.16 );
		const dx = Math.cos( wa ) * hw;
		const dz = Math.sin( wa ) * hw;
		const lean = rr( r, 0.15, 0.6 );
		const lx = Math.cos( ca + rr( r, - 0.8, 0.8 ) ) * lean;
		const lz = Math.sin( ca + rr( r, - 0.8, 0.8 ) ) * lean;
		const top = rr( r, 0.75, 1 );
		const v = [
			[ cx - dx, 0, cz - dz ],
			[ cx + dx, 0, cz + dz ],
			[ cx + lx * 0.3 - dx * 0.72, 0.5 * top, cz + lz * 0.3 - dz * 0.72 ],
			[ cx + lx * 0.3 + dx * 0.72, 0.5 * top, cz + lz * 0.3 + dz * 0.72 ],
			[ cx + lx, top, cz + lz ],
		];
		for ( let k = 0; k < 5; k ++ ) pos.set( v[ k ], ( b * 5 + k ) * 3 );
		const o = b * 5;
		idx.set( [ o, o + 1, o + 3, o, o + 3, o + 2, o + 2, o + 3, o + 4 ], b * 9 );

	}
	return { pos, idx };

}
