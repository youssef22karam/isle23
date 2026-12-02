		// the sand and a step beyond it: a bush is wider than a lattice point, and none may stand on the beach
		for ( let j = 0; j < M; j ++ ) {

			for ( let i = 0; i < M; i ++ ) {

				let s = 0;
				for ( let b = - 1; b <= 1; b ++ ) {

					const jj = j + b;
					if ( jj < 0 || jj >= M ) continue;
					for ( let a = - 1; a <= 1; a ++ ) {

						const ii = i + a;
						if ( ii >= 0 && ii < M && D.beach[ jj * M + ii ] > s ) s = D.beach[ jj * M + ii ];

					}

				}
				D.sand[ j * M + i ] = s;

			}

		}

	}

	_env( rx, rz, x0, z0 ) {

		const M = CELL / LAT + 1;
		const i = Math.min( M - 1, Math.round( rx / LAT ) ), j = Math.min( M - 1, Math.round( rz / LAT ) );
		const q = j * M + i, k = ( j + 1 ) * LN + ( i + 1 );
		const L = this._L, D = this._D, e = this._e;
		e.h = L.h[ k ];
		e.sea = L.sea[ k ];
		e.fresh = L.fresh[ k ];
		e.swamp = L.swamp[ k ];
		e.body = L.body[ k ];
		e.wet = L.wet[ k ];
		e.sl = D.sl[ q ];
		e.beach = D.beach[ q ];
		e.sand = D.sand[ q ];
		e.bare = D.bare[ q ];
		e.coast = D.coast[ q ];
		e.marsh = D.marsh[ q ];
		e.fs = D.fs[ q ];
		e.F = D.F[ q ];
		e.dsx = D.dsx[ q ];
		e.dsz = D.dsz[ q ];
		e.vx = x0 + rx;
		e.vz = z0 + rz;
		e.land = e.h > 0.25 && e.bare < 0.62;
		e._nav = - 1;
		return e;

	}

	// ------------------------------------------------------------------------------- one cell of plants

	_generate( cx, cz ) {

		const d = this.data;
		const x0 = cx * CELL, z0 = cz * CELL;
		let site = false;
		for ( const [ ox, oz ] of [ [ 0.5, 0.5 ], [ 0.1, 0.1 ], [ 0.9, 0.1 ], [ 0.1, 0.9 ], [ 0.9, 0.9 ] ] ) {

			if ( d.worldHeightAt( x0 + ox * CELL, z0 + oz * CELL ) > - 2.2 ) { site = true; break; }

		}
		if ( ! site ) {

			const desc = d.descriptorAt( x0 + CELL / 2, z0 + CELL / 2 );
			if ( desc && ! d.gridFor( desc ) && Math.max( Math.abs( x0 - desc.cx ), Math.abs( z0 - desc.cz ) ) < desc.half + 600 ) return null;
			return EMPTY;

		}
		const desc = this._desc = d.descriptorAt( x0 + CELL / 2, z0 + CELL / 2 );
		const grid = this._grid = desc ? d.gridFor( desc ) : null;
		if ( desc && ! grid ) return null;
		if ( ! this._lattice( x0, z0 ) ) return EMPTY;
		this._derive( x0, z0 );

		const t = this.tier, dens = t.density;
		const rand = SP.mulberry32( hashCell( cx, cz, 0x51f3 ) );
		const recs = {};
		const ox = d.offsetX, oz = d.offsetZ;
		let any = false;
		for ( let cls = 0; cls < 3; cls ++ ) {

			const list = this.byClass[ cls ];
			const n = Math.round( CELL / CLASS_STEP[ cls ] );
			const st = CELL / n;
			for ( let gz = 0; gz < n; gz ++ ) {

				for ( let gx = 0; gx < n; gx ++ ) {

					const rx = ( gx + rand() ) * st, rz = ( gz + rand() ) * st;
					const roll = rand(), pickR = rand();
					const e = this._env( rx, rz, x0, z0 );
					if ( e.h < - 2 ) continue;
					let total = 0;
					for ( const sp of list ) {

						const w = sp.fit( e ) * dens;
						this._w[ sp.i ] = w > 0 ? w : 0;
						total += this._w[ sp.i ];

					}
					if ( total <= 0 || roll >= Math.min( 1, total ) ) continue;
					let pick = pickR * total, sp = list[ list.length - 1 ];
					for ( const s of list ) {

						pick -= this._w[ s.i ];
						if ( pick <= 0 && this._w[ s.i ] > 0 ) { sp = s; break; }

					}
					if ( cls < 2 && this.exclude.length && this._excluded( e.vx, e.vz ) ) continue;
					const y = sp.floats ? rand() * 0.012 : d.heightAt( e.vx - ox, e.vz - oz );
					if ( ! sp.water && y < 0.05 ) continue;
					const v = sp.pick ? sp.pick( e, rand ) : ( rand() * sp.keys.length ) | 0;
					this._push( recs, sp, v, rx, y, rz, e, rand );
					any = true;

				}

			}

		}
		if ( ! any ) return EMPTY;
		const cell = { empty: false, recs: {}, bb: null, count: 0 };
		let x0b = Infinity, y0b = Infinity, z0b = Infinity, x1b = - Infinity, y1b = - Infinity, z1b = - Infinity;
		for ( const key in recs ) {

			const a = new Float32Array( recs[ key ] );
			const tmp = new Float32Array( RECORD );
			for ( let i = a.length / RECORD - 1; i > 0; i -- ) {

				const j = ( rand() * ( i + 1 ) ) | 0;
				tmp.set( a.subarray( i * RECORD, i * RECORD + RECORD ) );
				a.copyWithin( i * RECORD, j * RECORD, j * RECORD + RECORD );
				a.set( tmp, j * RECORD );

			}
			cell.recs[ key ] = a;
			cell.count += a.length / RECORD;
			const reach = this.layers[ key ][ 0 ].reach;
			for ( let i = 0; i < a.length; i += RECORD ) {

				const r = reach * Math.max( a[ i + 3 ], a[ i + 11 ] ) + 0.25;
				const x = a[ i ], y = a[ i + 1 ], z = a[ i + 2 ];
				if ( x - r < x0b ) x0b = x - r;
				if ( x + r > x1b ) x1b = x + r;
				if ( y - r < y0b ) y0b = y - r;
				if ( y + r > y1b ) y1b = y + r;
				if ( z - r < z0b ) z0b = z - r;
				if ( z + r > z1b ) z1b = z + r;

			}

		}
		cell.bb = [ x0b, y0b, z0b, x1b, y1b, z1b ];
		return cell;

	}

	_excluded( vx, vz ) {

		for ( const x of this.exclude ) if ( Math.hypot( vx - x.x, vz - x.z ) < x.r ) return true;
		return false;

	}

	_push( recs, sp, v, rx, y, rz, e, rand ) {

		const s = SP.rr( rand, sp.scale[ 0 ], sp.scale[ 1 ] ) * ( sp.size ? sp.size( e ) : 1 );
		const tl = sp.tilt || 0;
		let yaw = rand() * TAU;
		if ( sp.seaLean && e.coast > 0.25 && ( e.dsx !== 0 || e.dsz !== 0 ) ) yaw = sp.lean[ v ] - Math.atan2( - e.dsz, - e.dsx ) + ( rand() - 0.5 ) * 0.9;
		this._euler.set( ( rand() - 0.5 ) * 2 * tl, yaw, ( rand() - 0.5 ) * 2 * tl );
		this._quat.setFromEuler( this._euler );
		const q = this._quat;
		const sy = s * SP.rr( rand, 0.92, 1.1 );
		const b = SP.rr( rand, 0.88, 1.08 );
		let tr = b * SP.rr( rand, 0.93, 1.07 ), tg = b, tb = b * SP.rr( rand, 0.9, 1.1 );
		if ( sp.foliage ) {

			const salt = e.coast * ( 1 - e.F ) * 0.08;
			tr *= 1 + salt; tb *= 1 - salt * 1.5;
			// Brooding dark forest-green dread tone across wetlands & swamp margins
			const swampDark = Math.max( e.marsh, e.swamp, e.body === 5 ? 0.92 : 0 );
			if ( swampDark > 0.04 ) {

				const dK = Math.min( 1, swampDark * 1.15 );
				tr *= 1 - dK * 0.42;
				tg *= 1 - dK * 0.26;
				tb *= 1 - dK * 0.34;

			}
			const cool = sstep( 120, 360, e.h ) * 0.1;
			tr *= 1 - cool; tb *= 1 + cool * 0.5;

		}
		const key = sp.keys[ v ];
		const list = recs[ key ] || ( recs[ key ] = [] );
		list.push( rx, y - ( sp.sink || 0 ) * s, rz, sy, q.x, q.y, q.z, q.w, tr, tg, tb, s );

	}

	// ------------------------------------------------------------------------------- the buffers

	_runs( layer, camera ) {

		if ( ! camera || ! camera.projectionMatrix || ! camera.matrixWorldInverse ) return null;
		let spans = layer.spans;
		if ( camera.isShadowCamera ) {

			const ci = camera.cascadeIndex ?? 0;
			const cc = camera.cascadeCount ?? 1;
			const farCascade = cc > 1 && ci === cc - 1;
			if ( farCascade ) {

				// Far shadow cascade: ONLY the canopy trees' imposters (with their near / mid plants copied in tailSpans)
				if ( layer.tier !== 2 || layer.cls > 0 ) return NO_RUNS;
				spans = layer.shadowSpans || ( layer.shadowSpans = layer.spans.concat( layer.tailSpans ) );

			} else if ( ci === 0 ) {

				// Near cascade (10 m): the full models only
				if ( layer.tier !== 0 ) return NO_RUNS;

			} else {

				// Mid cascade (55 m): full and simplified models (no imposters)
				if ( layer.tier === 2 ) return NO_RUNS;

			}

		}
		if ( ! spans.length ) return NO_RUNS;
		if ( CullState.drawWhole ) {

			let a = Infinity, b = 0;
			for ( let i = 0; i < spans.length; i += 3 ) { a = Math.min( a, spans[ i + 1 ] ); b = Math.max( b, spans[ i + 1 ] + spans[ i + 2 ] ); }
			return [ a, b - a ];

		}
		const view = this.cull.view( camera );
		const slot = view.slot * 2 + ( camera.isShadowCamera ? 1 : 0 );
		return visibleRuns( spans, this.cellSet, view, layer.runs[ slot ] || ( layer.runs[ slot ] = [] ), layer.gap );

	}

	_rebuild( vx, vz ) {

		this._dirty = false;
		this._sinceRebuild = 0;
		this._rvx = vx;
		this._rvz = vz;
		this._scratchAt = 0;
		const d = this.data;
		for ( const l of this.layerList ) {

			l.n = 0; l.w = 0; l.tailN = 0;
			l.spans.length = 0; l.tailSpans.length = 0; l.shadowSpans = null;

		}
		const R = this.maxRadius;
		const n = Math.ceil( ( R + CELL ) / CELL );
		const list = [];
		for ( let dz = - n; dz <= n; dz ++ ) {

			for ( let dx = - n; dx <= n; dx ++ ) {

				const cx = this._ccx + dx, cz = this._ccz + dz;
				const cell = this.cells.get( cx + ',' + cz );
				if ( ! cell || cell.empty ) continue;
				const dist = Math.hypot( ( cx + 0.5 ) * CELL - vx, ( cz + 0.5 ) * CELL - vz );
				if ( dist > R + CELL ) continue;
				const bx = cx * CELL - d.offsetX, bz = cz * CELL - d.offsetZ;
				list.push( { cell, dist, bx, bz, mx: bx + CELL * 0.5, mz: bz + CELL * 0.5, jobs: [] } );

			}

		}
		list.sort( ( a, b ) => a.dist - b.dist );
		// pass 1: the distance LOD. Every plant goes to the band(s) it can be seen in from here: a square wholly inside
		// one band goes there as it is; a square a band edge runs through is sorted plant by plant, and a plant inside
		// a hand-over goes to both bands (the shader shows each through the complement of the other's screen-door)
		const ex = vx - d.offsetX, ez = vz - d.offsetZ;
		const HALF = CELL * 0.7072;
		let planted = 0;
		for ( const c of list ) {

			for ( const key in c.cell.recs ) {

				const sp = this.speciesOf[ key ];
				if ( c.dist - CELL * 0.72 > sp.farT ) continue;
				const all = c.cell.recs[ key ];
				const trio = this.layers[ key ];
				planted += all.length / RECORD;
				const lo = c.dist - HALF, hi = c.dist + HALF;
				// [ from, to ) of each band, the hand-overs included
				const bands = this._bands || ( this._bands = new Float64Array( 6 ) );
				bands[ 0 ] = - 1; bands[ 1 ] = sp.out0;
				bands[ 2 ] = sp.in1; bands[ 3 ] = sp.out1;
				bands[ 4 ] = sp.in2; bands[ 5 ] = Infinity;
				let whole = - 1;
				for ( let band = 0; band < 3; band ++ ) {

					const from = bands[ band * 2 ], to = bands[ band * 2 + 1 ];
					const nextFrom = band < 2 ? bands[ band * 2 + 2 ] : Infinity, prevTo = band > 0 ? bands[ band * 2 - 1 ] : - Infinity;
					if ( lo > Math.max( from, prevTo ) && hi < Math.min( to, nextFrom ) ) { whole = band; break; }

				}
				if ( whole >= 0 ) { this._route( c, trio, whole, all ); continue; }
				for ( let band = 0; band < 3; band ++ ) {

					const from = bands[ band * 2 ], to = bands[ band * 2 + 1 ];
					if ( hi <= from || lo >= to ) continue;
					const start = this._take( all.length );
					const S = this._scratch;
					let n = start;
					for ( let i = 0; i < all.length; i += RECORD ) {

						const dd = Math.hypot( c.bx + all[ i ] - ex, c.bz + all[ i + 2 ] - ez );
						if ( dd <= from || dd >= to ) continue;
						for ( let k = 0; k < RECORD; k ++ ) S[ n + k ] = all[ i + k ];
						n += RECORD;

					}
					this._scratchAt = n;
					if ( n > start ) this._route( c, trio, band, S.subarray( start, n ) );

				}

			}

		}
		// pass 2: write in sector order for tight frustum culling; near & mid canopy trees are also copied into the imposter layer's tail for the far shadow cascade
		const order = sectorOrder( list, vx - d.offsetX, vz - d.offsetZ, CELL );
		this.cellSet.begin( list.length );
		for ( const c of list ) {

			const b = c.cell.bb;
			this.cellSet.set( c.idx, c.bx + b[ 0 ], b[ 1 ], c.bz + b[ 2 ], c.bx + b[ 3 ], b[ 4 ], c.bz + b[ 5 ] );

		}
		for ( const c of order ) {

			const jobs = c.jobs;
			for ( let j = 0; j < jobs.length; j += 2 ) {

				const layer = jobs[ j ], src = jobs[ j + 1 ], count = src.length / RECORD;
				this._copy( layer, layer.w, src, c.bx, c.bz );
				layer.spans.push( c.idx, layer.w, count );
				layer.w += count;
				const twin = layer.twin;
				if ( twin ) {

					const at = twin.n + twin.tailN;
					if ( at + count <= twin.room ) {

						this._copy( twin, at, src, c.bx, c.bz );
						twin.tailSpans.push( c.idx, at, count );
						twin.tailN += count;

					}

				}

			}
			c.jobs = null;

		}
		for ( const l of this.layerList ) this._upload( l );
		this.planted = planted;

	}

	// room for n floats in the scratch the sorted squares are written to (earlier views keep their old buffer)
	_take( n ) {

		if ( this._scratchAt + n > this._scratch.length ) {

			this._scratch = new Float32Array( Math.max( this._scratch.length * 2, n * 4 ) );
			this._scratchAt = 0;

		}
		return this._scratchAt;

	}

	// hand a run of plants to a level of detail. If that level's budget is full they go to the next coarser one,
	// marked (a negative width) so its shader draws them whole, however near they are: a plant is never dropped
	// while a coarser model of it can still be drawn, and never left to pop in later.
	_route( c, trio, tier, src ) {

		const count = src.length / RECORD;
		let t = tier;
		while ( t < 2 && trio[ t ].n + count > trio[ t ].capacity ) t ++;
		const layer = trio[ t ];
		if ( layer.n + count > layer.capacity ) return;
		if ( t !== tier ) {

			const start = this._take( src.length );
			const S = this._scratch;
			S.set( src, start );
			for ( let i = start + 11, e = start + src.length; i < e; i += RECORD ) S[ i ] = - Math.abs( S[ i ] );
			this._scratchAt = start + src.length;
			src = S.subarray( start, start + src.length );

		}
		layer.n += count;
		c.jobs.push( layer, src );

	}

	_copy( layer, at, src, bx, bz ) {

		const dst = layer.data, base = at * RECORD;
		dst.set( src, base );
		for ( let i = base, e = base + src.length; i < e; i += RECORD ) {

			dst[ i ] += bx;
			dst[ i + 2 ] += bz;

		}

	}

	_upload( layer ) {

		const total = layer.n + layer.tailN;
		layer.geometry.instanceCount = layer.n;
		layer.mesh.visible = total > 0;
		if ( total === 0 ) return;
		if ( Array.isArray( layer.buffer.updateRanges ) ) {

			layer.buffer.updateRanges.length = 0;
			layer.buffer.updateRanges.push( { start: 0, count: total * RECORD } );

		}
		layer.buffer.needsUpdate = true;

	}

	// ------------------------------------------------------------------------------- streaming

	warm( cameraPos, budgetMs = 600 ) {

		this.update( 0, { position: cameraPos }, false, budgetMs, true );

	}

	update( dt, camera, shifting = false, budgetMs = this.tier.budget, force = false ) {

		const d = this.data, P = this.params.fields;
		P.eye.value.copy( camera.position );
		P.offset.value.set( d.offsetX, d.offsetZ );
		P.wind.value = Math.min( 2.2, Math.max( 0.3, ( G.windSpeed.value || 6 ) / 6 ) );
		if ( this.grass ) this.grass.update( camera, d, G.cameraUnderwater.value > 0.5 );
		if ( shifting ) return;

		const vx = camera.position.x + d.offsetX, vz = camera.position.z + d.offsetZ;
		const offsetMoved = d.offsetX !== this._ox || d.offsetZ !== this._oz;
		if ( offsetMoved ) {

			this._ox = d.offsetX;
			this._oz = d.offsetZ;
			this._dirty = true;

		}
		const ccx = Math.floor( vx / CELL ), ccz = Math.floor( vz / CELL );
		const moved = ccx !== this._ccx || ccz !== this._ccz;
		if ( moved || offsetMoved ) {

			this._ccx = ccx;
			this._ccz = ccz;
			this._dirty = true;
			const R = this.maxRadius + CELL;
			const n = Math.ceil( R / CELL );
			this.queue.length = 0;
			for ( let dz = - n; dz <= n; dz ++ ) {

				for ( let dx = - n; dx <= n; dx ++ ) {

					const dist = Math.hypot( dx, dz ) * CELL;
					if ( dist > R ) continue;
					const key = ( ccx + dx ) + ',' + ( ccz + dz );
					if ( ! this.cells.has( key ) ) this.queue.push( [ ccx + dx, ccz + dz, dist ] );

				}

			}
			this.queue.sort( ( a, b ) => a[ 2 ] - b[ 2 ] );
			if ( this.cells.size > 2600 ) {

				for ( const key of this.cells.keys() ) {

					const [ x, z ] = key.split( ',' ).map( Number );
					if ( Math.abs( x - ccx ) > n + 5 || Math.abs( z - ccz ) > n + 5 ) this.cells.delete( key );

				}

			}

		}
		const t0 = performance.now();
		while ( this.queue.length && performance.now() - t0 < budgetMs ) {

			const [ cx, cz ] = this.queue.shift();
			const cell = this._generate( cx, cz );
			if ( ! cell ) continue;
			this.cells.set( cx + ',' + cz, cell );
			if ( ! cell.empty ) this._dirty = true;

		}
		this._sinceRebuild ++;
		// the plants are routed to their levels of detail again whenever the eye has moved a few metres
		const lodMoved = Math.hypot( vx - this._rvx, vz - this._rvz ) > LOD_STEP;
		if ( lodMoved ) this._dirty = true;
		if ( this._dirty && ( force || offsetMoved || lodMoved || ! this.queue.length || this._sinceRebuild >= 18 ) ) this._rebuild( vx, vz );

	}

	stats() {

		return { planted: this.planted, cells: this.cells.size, pending: this.queue.length };

	}

}

// ----------------------------------------------------------------------------------------------- grass

class FloraGrass {

	constructor( { scene, module, terrainGPU, tier, params } ) {

		this.params = params;
		this.material = createGrassMaterial( module, terrainGPU );
		params.fields.grassDensity.value = tier.grass.density;
		const g = tier.grass;
		this.cull = new ViewCull();
		// Two LOD wrapped grass grids (5 blades near, 3 blades far), each sorted into square tiles so a pass only
		// submits the tiles inside its fade radius and its view (the rest were drawn and then collapsed)
		this.near = this._layer( scene, g.near, 5, 64, 0.78, 0.38, [ 23, 30, - 1, 0 ], 5, 8 );
		this.far = this._layer( scene, g.far, 3, 256, 0.78, 1.65, [ 86, 114, 18, 28 ], 9, 16 );

	}

	_layer( scene, n, blades, extent, bladeH, bladeW, fade, seed, T ) {

		const t = SP.tuftGeometry( blades, seed );
		const geometry = new InstancedBufferGeometry();
		geometry.setAttribute( 'position', new Float32BufferAttribute( t.pos, 3 ) );
		geometry.setIndex( Array.from( t.idx ) );
		const raw = new Float32Array( n * n * 4 );
		const r = SP.mulberry32( seed + 99 );
		for ( let j = 0; j < n; j ++ ) {

			for ( let i = 0; i < n; i ++ ) {

				const k = ( j * n + i ) * 4;
				raw[ k ] = ( i + r() ) / n;
				raw[ k + 1 ] = r();
				raw[ k + 2 ] = ( j + r() ) / n;
				raw[ k + 3 ] = r();

			}

		}
		// the same tufts, written tile by tile (T x T tiles over the grid)
		const count = new Int32Array( T * T + 1 );
		const tileOf = ( k ) => Math.min( T - 1, ( raw[ k + 2 ] * T ) | 0 ) * T + Math.min( T - 1, ( raw[ k ] * T ) | 0 );
		for ( let k = 0; k < raw.length; k += 4 ) count[ tileOf( k ) + 1 ] ++;
		for ( let i = 1; i <= T * T; i ++ ) count[ i ] += count[ i - 1 ];
		const tileStart = count.slice();
		const at = count.slice( 0, T * T );
		const off = new Float32Array( raw.length );
		for ( let k = 0; k < raw.length; k += 4 ) {

			const d = at[ tileOf( k ) ] ++ * 4;
			off[ d ] = raw[ k ]; off[ d + 1 ] = raw[ k + 1 ]; off[ d + 2 ] = raw[ k + 2 ]; off[ d + 3 ] = raw[ k + 3 ];

		}
		const buffer = new InstancedInterleavedBuffer( off, 4 );
		geometry.setAttribute( 'aOffset', new InterleavedBufferAttribute( buffer, 4, 0 ) );
		geometry.instanceCount = n * n;
		buffer.needsUpdate = true;
		const mesh = new Mesh( geometry, this.material );
		mesh.name = 'flora grass ' + extent;
		mesh.frustumCulled = false;
		mesh.castShadow = false;
		mesh.receiveShadow = true;
		mesh.staticVelocity = true;
		mesh.layers.set( LAYERS.OPAQUE );
		mesh.renderOrder = - 20;
		mesh.drawParams = [ extent, bladeH, bladeW, fade[ 0 ], fade[ 1 ], fade[ 2 ], fade[ 3 ] ];
		const tiles = { T, E: extent, start: tileStart, fadeOut: fade[ 1 ] + 2, fadeIn: fade[ 2 ] - 2, runs: new Map() };
		mesh.onBeforeRender = ( _r, _s, camera ) => { mesh.instanceRanges = this._runs( tiles, camera ); };
		scene.add( mesh );
		return mesh;

	}

	// The runs of tufts a pass can see: every tile of the wrapped grid is where the eye puts it (one to four boxes
	// where it straddles the wrap), and only tiles inside the fade ring and the pass's view are drawn.
	_runs( tiles, camera ) {

		if ( CullState.drawWhole || ! camera || ! camera.projectionMatrix || ! camera.matrixWorldInverse ) return null;
		const { T, E, start } = tiles;
		const view = this.cull.view( camera );
		const P = view.planes;
		const ex = this.params.fields.eye.value.x, ey = this.params.fields.eye.value.y, ez = this.params.fields.eye.value.z;
		const y0 = ey - 320, y1 = ey + 260;
		const base = [ ex - E * 0.5, ez - E * 0.5 ];
		const fo2 = tiles.fadeOut * tiles.fadeOut, fi = tiles.fadeIn;
		const out = tiles.runs.get( camera ) || [];
		tiles.runs.set( camera, out );
		out.length = 0;
		const step = E / T;
		const pieces = ( a, axis, res ) => {

			// world interval(s) of the tile interval [ a, a + step ) along one axis
			const b0 = base[ axis ];
			const w = b0 + ( ( ( a - b0 ) % E ) + E ) % E, wEnd = w + step;
			res.length = 0;
			if ( wEnd <= b0 + E + 1e-6 ) res.push( w, wEnd );
			else res.push( w, b0 + E, b0, b0 + ( wEnd - b0 - E ) );
			return res;

		};
		const px = [], pz = [];
		const boxVisible = ( x0, z0, x1, z1 ) => {

			const dx = Math.max( x0 - ex, 0, ex - x1 ), dz = Math.max( z0 - ez, 0, ez - z1 );
			if ( dx * dx + dz * dz > fo2 ) return false;
			if ( fi > 0 ) {

				const fx = Math.max( Math.abs( x0 - ex ), Math.abs( x1 - ex ) ), fz = Math.max( Math.abs( z0 - ez ), Math.abs( z1 - ez ) );
				if ( fx * fx + fz * fz < fi * fi ) return false;

			}
			for ( let k = 0; k < 24; k += 4 ) {

				const a = P[ k ], b = P[ k + 1 ], c = P[ k + 2 ];
				if ( a * ( a > 0 ? x1 + 1 : x0 - 1 ) + b * ( b > 0 ? y1 : y0 ) + c * ( c > 0 ? z1 + 1 : z0 - 1 ) + P[ k + 3 ] < 0 ) return false;

			}
			return true;

		};
		for ( let tz = 0; tz < T; tz ++ ) {

			pieces( tz * step, 1, pz );
			for ( let tx = 0; tx < T; tx ++ ) {

				const tile = tz * T + tx, first = start[ tile ], n = start[ tile + 1 ] - first;
				if ( n <= 0 ) continue;
				pieces( tx * step, 0, px );
				let vis = false;
				for ( let i = 0; i < px.length && ! vis; i += 2 ) for ( let j = 0; j < pz.length && ! vis; j += 2 ) vis = boxVisible( px[ i ], pz[ j ], px[ i + 1 ], pz[ j + 1 ] );
				if ( ! vis ) continue;
				const k = out.length;
				if ( k && out[ k - 2 ] + out[ k - 1 ] === first ) out[ k - 1 ] += n;
				else out.push( first, n );

			}

		}
		// at most 12 draws: close the smallest gaps first
		while ( out.length > 24 ) {

			let best = 2, gap = Infinity;
			for ( let r = 2; r < out.length; r += 2 ) {

				const g = out[ r ] - ( out[ r - 2 ] + out[ r - 1 ] );
				if ( g < gap ) { gap = g; best = r; }

			}
			out[ best - 1 ] = out[ best ] + out[ best + 1 ] - out[ best - 2 ];
			out.splice( best, 2 );

		}
		return out;

	}

	// The blades are hidden where they cannot be seen: under the water, and wherever there is no land within their
	// reach (open sea). They are ~400 000 vertices a frame that are drawn (and then collapsed) with no culling at all.
	update( camera, data, under ) {

		if ( ! data ) return;
		this._t = ( this._t ?? 0 ) - 1;
		if ( this._t <= 0 ) {

			this._t = 24;
			const px = camera.position.x, pz = camera.position.z;
			let land = data.heightAt( px, pz ) > - 0.3;
			for ( let r = 30; r <= 150 && ! land; r += 40 ) {

				for ( let k = 0; k < 12; k ++ ) {

					const a = k * 0.5236 + r;
					if ( data.heightAt( px + Math.cos( a ) * r, pz + Math.sin( a ) * r ) > - 0.3 ) { land = true; break; }

				}

			}
			this._land = land;

		}
		const show = ! under && this._land !== false;
		if ( this.near.visible !== show ) this.near.visible = this.far.visible = show;

	}

}
