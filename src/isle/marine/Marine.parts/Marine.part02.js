
		if ( this.SHADOW > 0 && this.shadowDirty ) {

			const floorY = this.data.heightAt( cs.cx, cs.cz );
			this.updateShadowMatrix( cs.cx, min( - 4, floorY + 14 ), cs.cz );
			this.shadowDirty = false;
			this._bakeShadowPass( encoder );

		} else {

			for ( let i = 0; i < 3; i ++ ) m[ 48 + i ] = this._sun[ i ];

		}

		const night = G.night.value || 0;
		const dayFactor = max( 0.14, 1.0 - night * 0.84 );
		const vx = cs.cx + this.data.offsetX, vz = cs.cz + this.data.offsetZ;
		const res = F.resolution.value;
		const W = res.x || 1280, H = res.y || 720;

		m[ 32 ] = cs.cx; m[ 33 ] = cs.cy; m[ 34 ] = cs.cz; m[ 35 ] = G.time.value;
		m[ 36 ] = cs.rx; m[ 37 ] = cs.ry; m[ 38 ] = cs.rz; m[ 39 ] = cs.tanX;
		m[ 40 ] = cs.ux; m[ 41 ] = cs.uy; m[ 42 ] = cs.uz; m[ 43 ] = cs.tanY;
		m[ 44 ] = cs.fx; m[ 45 ] = cs.fy; m[ 46 ] = cs.fz; m[ 47 ] = camera.near || 0.1;
		m[ 51 ] = zoneP( vx, vz, cs.cy );
		m[ 52 ] = W; m[ 53 ] = H; m[ 54 ] = 1 / W; m[ 55 ] = 1 / H;
		m[ 56 ] = G.exposure.value || 0.68;
		m[ 57 ] = dayFactor;
		m[ 58 ] = this.det;
		m[ 59 ] = G.seaLevel.value || 0;
		// res.y carries cameraUnderwater (1 underwater, 0 above water)
		m[ 53 ] = G.cameraUnderwater.value > 0.5 ? 1 : 0;

		this.queue.writeBuffer( this.ubo, 0, m );

	}

	_bakeShadowPass( encoder ) {

		const r = encoder.beginRenderPass( {
			colorAttachments: [],
			depthStencilAttachment: { view: this.tShadowView, depthClearValue: 1, depthLoadOp: 'clear', depthStoreOp: 'store' },
		} );
		r.setBindGroup( 0, this.bg0s );
		for ( let k = 0; k < this.activeChunks.length; k ++ ) {
			const ch = this.activeChunks[ k ];
			r.setBindGroup( 1, this.bgChunks, [ ch._slot * CHUNK_UBO_STRIDE ] );
			if ( ch.T.ni > 0 ) {
				r.setPipeline( this.pTerrSh );
				r.setVertexBuffer( 0, ch.vbTerrain );
				r.setVertexBuffer( 1, ch.ibSolids );
				r.setIndexBuffer( ch.ibTerrain, 'uint32' );
				r.drawIndexed( ch.T.ni, 1, 0, 0, ch.Wd.solids.nSolid );
			}
			r.setPipeline( this.pSolidSh );
			r.setVertexBuffer( 0, this.vbMesh );
			r.setVertexBuffer( 1, ch.ibSolids );
			r.setIndexBuffer( this.ibMesh, 'uint32' );
			for ( let i = 0; i < 12; i ++ ) {
				const g = ch.Wd.solids.ranges[ i ];
				if ( g[ 1 ] ) r.drawIndexed( this.meshes[ i ].ib.length, g[ 1 ], this.meshes[ i ].i0, this.meshes[ i ].v0, g[ 0 ] );
			}
			if ( this.LV < 2 ) {
				for ( let i = 0; i < NCHUNK; i ++ ) {
					if ( ch.Wd.chunks[ i ].n ) {
						r.setVertexBuffer( 1, ch.ibChunk[ i ] );
						r.drawIndexed( this.meshes[ 14 + i ].ib.length, ch.Wd.chunks[ i ].n, this.meshes[ 14 + i ].i0, this.meshes[ 14 + i ].v0, 0 );
					}
				}
				for ( let i = 0; i < 6; i ++ ) {
					if ( ch.Wd.props[ i ].n ) {
						r.setVertexBuffer( 1, ch.ibProp[ i ] );
						r.drawIndexed( this.meshes[ 4 + i ].ib.length, ch.Wd.props[ i ].n, this.meshes[ 4 + i ].i0, this.meshes[ 4 + i ].v0, 0 );
					}
				}
			}
			if ( ch.Wd.big.n > 0 ) {
				r.setPipeline( this.pLeafSh );
				r.setVertexBuffer( 0, ch.ibBig );
				r.draw( 6, ch.Wd.big.n );
			}
		}
		r.end();

	}

// Draws the runs of a chunk's instances whose 24 m cells are in view and in [ minD, maxD ] (x det) of the eye. The
	// cells are walked as one sequence, so neighbours across a row boundary are one draw, not two.
	_drawChunkCells( r, ch, start, lo, hi, mar, indexed, verts, minD, maxD, nSolidInst = 0 ) {

		const cs = this._camState;
		const cx = cs.cx, cy = cs.cy, cz = cs.cz;
		const fx = cs.fx, fy = cs.fy, fz = cs.fz;
		const rx = cs.rx, ry = cs.ry, rz = cs.rz;
		const ux = cs.ux, uy = cs.uy, uz = cs.uz;
		const tx = cs.tanX, ty = cs.tanY;
		const ds = indexed === 1 ? 1 : this.det * this.det;
		const hw = CELLW * 0.5, ex = hw + mar, min2 = minD * minD * ds, max2 = maxD * maxD * ds;
		const ox = ch.x0 - this.data.offsetX, oz = ch.z0 - this.data.offsetZ;
		const N = SUBCELLS * SUBCELLS;

		let run = - 1, nd = 0;
		for ( let c = 0; c <= N; c ++ ) {

			let v = false;
			if ( c < N ) {

				const l = lo[ c ], h = hi[ c ];
				if ( l <= h ) {

					const rw = ( c / SUBCELLS ) | 0, x = c - rw * SUBCELLS;
					const pz = oz + ( rw + 0.5 ) * CELLW - cz, hz = max( abs( pz ) - hw, 0 );
					if ( hz * hz < max2 ) {

						const px = ox + ( x + 0.5 ) * CELLW - cx, py = ( l + h ) * 0.5 - cy, ey = ( h - l ) * 0.5 + mar;
						const hx = max( abs( px ) - hw, 0 ), h2 = hx * hx + hz * hz;
						if ( h2 < max2 && h2 >= min2 ) {

							const lim = px * fx + py * fy + pz * fz + ex * abs( fx ) + ey * abs( fy ) + ex * abs( fz );
							if ( lim >= 0 && abs( px * rx + py * ry + pz * rz ) - ex * ( abs( rx ) + abs( rz ) ) - ey * abs( ry ) <= lim * tx ) {

								v = abs( px * ux + py * uy + pz * uz ) - ex * ( abs( ux ) + abs( uz ) ) - ey * abs( uy ) <= lim * ty;

							}

						}

					}

				}

			}
			if ( v ) {

				if ( run < 0 ) run = c;

			} else if ( run >= 0 ) {

				const a = start[ run ], n = start[ c ] - a;
				if ( n > 0 ) {

					if ( indexed === 1 ) r.drawIndexed( n * 6, 1, a * 6, 0, nSolidInst );
					else if ( indexed ) r.drawIndexed( indexed.ib.length, n, indexed.i0, indexed.v0, a );
					else r.draw( verts, n, 0, a );
					nd ++;

				}
				run = - 1;

			}

		}
		this.drawCalls += nd;

	}

	// Draws the Garden into SceneRenderer's opaque HDR pass, FIRST (SceneRenderer.onOpaqueEarly, before the scene's meshes and the
	// sky): everything here is closer than the old sea floor that the depth test then rejects before it is shaded.
	// Only the chunks in view are walked, each layer only over the chunks inside its own reach.
	drawOpaque( r ) {

		const vis = this.visChunks, n = vis.length;
		this.drawCalls = 0;
		if ( n === 0 ) return;
		const det2 = this.det * this.det;
		const lim = ( d ) => d * d * det2; // squared reach of a layer whose base distance is d
		const CS = CHUNK_UBO_STRIDE;

		r.setBindGroup( 0, this.bg0 );

		// 1. 3D Surface Nets terrain
		r.setPipeline( this.pTerrain );
		const tLim = this.reach * this.reach;
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.T.ni === 0 || ch._dmin2 >= tLim ) continue;
			r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
			r.setVertexBuffer( 0, ch.vbTerrain );
			r.setVertexBuffer( 1, ch.ibSolids );
			r.setIndexBuffer( ch.ibTerrain, 'uint32' );
			this._drawChunkCells( r, ch, ch.T.start, ch.T.lo, ch.T.hi, 1.5, 1, 0, 0, this.reach, ch.Wd.solids.nSolid );

		}

		// 2. Solid meshes (boulders, sponges, corals, tubes, rock chunks, pebbles, whale flukes, shipwrecks)
		r.setPipeline( this.pSolid );
		r.setVertexBuffer( 0, this.vbMesh );
		r.setIndexBuffer( this.ibMesh, 'uint32' );
		const sLim = lim( 160 );
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch._dmin2 >= sLim ) continue;
			r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
			r.setVertexBuffer( 1, ch.ibSolids );
			for ( let i = 0; i < 12; i ++ ) {

				const g = ch.Wd.solids.ranges[ i ];
				if ( g[ 1 ] ) { r.drawIndexed( this.meshes[ i ].ib.length, g[ 1 ], this.meshes[ i ].i0, this.meshes[ i ].v0, g[ 0 ] ); this.drawCalls ++; }

			}
			for ( let i = 0; i < NCHUNK; i ++ ) {

				const c = ch.Wd.chunks[ i ];
				if ( ! c.n ) continue;
				const big = i > 2 && i < 6;
				r.setVertexBuffer( 1, ch.ibChunk[ i ] );
				this._drawChunkCells( r, ch, c.start, c.lo, c.hi, 3, this.meshes[ 14 + i ], 0, 0, i > 5 ? 30 : big ? 40 : 96 );
				if ( big ) this._drawChunkCells( r, ch, c.start, c.lo, c.hi, 3, this.meshes[ 20 + i ], 0, 40, 150 );

			}
			for ( let i = 0; i < 6; i ++ ) {

				const prp = ch.Wd.props[ i ];
				if ( ! prp.n ) continue;
				const lod = i === 3 || i === 4;
				r.setVertexBuffer( 1, ch.ibProp[ i ] );
				this._drawChunkCells( r, ch, prp.start, prp.lo, prp.hi, 3, this.meshes[ 4 + i ], 0, 0, lod ? 6 : 110 );
				if ( lod ) this._drawChunkCells( r, ch, prp.start, prp.lo, prp.hi, 3, this.meshes[ 18 + i ], 0, 6, 110 );

			}

		}

		// 3. Manta rays & fish schools
		r.setPipeline( this.pManta );
		r.setVertexBuffer( 0, this.vbMesh );
		r.setIndexBuffer( this.ibMesh, 'uint32' );
		const mLim = lim( 170 ), fLim = lim( 135 );
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.Wd.nManta > 0 && ch._dmin2 < mLim ) {

				r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
				r.setVertexBuffer( 1, ch.ibManta );
				r.drawIndexed( this.MANTA.ib.length, ch.Wd.nManta, this.MANTA.i0, this.MANTA.v0, 0 );
				this.drawCalls ++;

			}

		}
		r.setPipeline( this.pFish );
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.Wd.nFish > 0 && ch._dmin2 < fLim ) {

				r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
				r.setVertexBuffer( 1, ch.ibFish );
				r.drawIndexed( this.FISH.ib.length, ch.Wd.nFish, this.FISH.i0, this.FISH.v0, 0 );
				this.drawCalls ++;

			}

		}

		// 4. Kelp columns, ribbons & glowing ground cover carpets - the kelp's distance LOD: full leaves (8 rows) near,
		// simplified leaves (4 rows) to the hand-over, then one cross-plane imposter per column; the leaves that are not
		// part of a column (ribbon weeds) go on as thinned 3-row leaves out to 150 m
		const kMid = KELP_FLAT + KELP_XB;
		r.setPipeline( this.pLeaf );
		const l0 = lim( KELP_NEAR );
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.Wd.big.n > 0 && ch._dmin2 < l0 ) {

				r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
				r.setVertexBuffer( 0, ch.ibBig );
				this._drawChunkCells( r, ch, ch.Wd.big.start, ch.Wd.big.lo, ch.Wd.big.hi, 5, false, 16, 0, KELP_NEAR );

			}

		}
		r.setPipeline( this.pLeaf5 );
		const l1 = lim( kMid );
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.Wd.big.n > 0 && ch._dmin2 < l1 ) {

				r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
				r.setVertexBuffer( 0, ch.ibBig );
				this._drawChunkCells( r, ch, ch.Wd.big.start, ch.Wd.big.lo, ch.Wd.big.hi, 5, false, 8, KELP_NEAR, kMid );

			}

		}
		r.setPipeline( this.pLeafF );
		const l2 = lim( 150 );
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.Wd.bigF.n > 0 && ch._dmin2 < l2 ) {

				r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
				r.setVertexBuffer( 0, ch.ibBigF );
				this._drawChunkCells( r, ch, ch.Wd.bigF.start, ch.Wd.bigF.lo, ch.Wd.bigF.hi, 5, false, 6, kMid, 150 );

			}

		}
		// the kelp-column imposters: 8 triangles a column instead of its hundreds of leaves (cells from the hand-over
		// out; nearer columns in those cells collapse in the vertex stage)
		r.setPipeline( this.pKelpImp );
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.Wd.cols.n > 0 && ch._dmin2 < l2 ) {

				r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
				r.setVertexBuffer( 0, ch.ibCols );
				this._drawChunkCells( r, ch, ch.Wd.cols.start, ch.Wd.cols.lo, ch.Wd.cols.hi, 3, false, 24, Math.max( 0, KELP_FLAT - KELP_XB - CELLW * 1.5 ), 150 );

			}

		}
		r.setPipeline( this.pLeafS );
		const l3 = lim( 70 );
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.Wd.small.n > 0 && ch._dmin2 < l3 ) {

				r.setBindGroup( 1, this.bgChunks, [ ch._slot * CS ] );
				r.setVertexBuffer( 0, ch.ibSmall );
				this._drawChunkCells( r, ch, ch.Wd.small.start, ch.Wd.small.lo, ch.Wd.small.hi, 1.5, false, 6, 0, 70 );

			}

		}

	}

	// 5. Twinkling bioluminescent kelp glints. Additive and not depth-writing, so drawn after the scene's meshes
	// (SceneRenderer.onOpaquePass), as before.
	drawGlints( r ) {

		const vis = this.visChunks, n = vis.length;
		if ( n === 0 ) return;
		const gLim = 120 * 120 * this.det * this.det;
		let first = true;
		for ( let k = 0; k < n; k ++ ) {

			const ch = vis[ k ];
			if ( ch.Wd.nGl > 0 && ch._dmin2 < gLim ) {

				if ( first ) { first = false; r.setBindGroup( 0, this.bg0 ); r.setPipeline( this.pGl ); }
				r.setBindGroup( 1, this.bgChunks, [ ch._slot * CHUNK_UBO_STRIDE ] );
				r.setVertexBuffer( 0, ch.ibGl );
				r.draw( 4, ch.Wd.nGl );
				this.drawCalls ++;

			}

		}

	}

	// ---------------------------------------------------------------- 3D SDF Collision for Underwater Swimmer
	sampleWorldSD( lx, ly, lz ) {

		const wx = lx + this.data.offsetX, wz = lz + this.data.offsetZ;
		const cx = floor( wx / CHUNK_W ), cz = floor( wz / CHUNK_W );
		const ch = this.chunksMap.get( `${ cx },${ cz }` );
		if ( ! ch || ch.empty || ! ch.colD ) return - 1;
		const bY = sampleBaseY( ch.baseGrid, ch.ox, ch.oz, wx, wz );
		const cnx = NX_C >> 1, cny = NY_C >> 1, cnz = NZ_C >> 1, vs2 = VS * 2;
		const x = ( wx - ch.ox ) / vs2, y = ( ly - bY - OY_REL ) / vs2, z = ( wz - ch.oz ) / vs2;
		if ( y < 1 || y >= cny - 2 || x < 1 || x >= cnx - 2 || z < 1 || z >= cnz - 2 ) return y < 1 ? 1 : - 1;
		const ix = x | 0, iy = y | 0, iz = z | 0, u = x - ix, v = y - iy, w = z - iz;
		const col = ch.colD, sl = cnx * cny;
		const i0 = ix + cnx * ( iy + cny * iz );
		const a00 = col[ i0 ] + ( col[ i0 + 1 ] - col[ i0 ] ) * u;
		const a10 = col[ i0 + cnx ] + ( col[ i0 + cnx + 1 ] - col[ i0 + cnx ] ) * u;
		const a01 = col[ i0 + sl ] + ( col[ i0 + sl + 1 ] - col[ i0 + sl ] ) * u;
		const a11 = col[ i0 + sl + cnx ] + ( col[ i0 + sl + cnx + 1 ] - col[ i0 + sl ] ) * u;
		const b0 = a00 + ( a10 - a00 ) * v, b1 = a01 + ( a11 - a01 ) * v;
		return ( b0 + ( b1 - b0 ) * w ) / 127;

	}

	ownsFloorAt( lx, lz ) {

		const wx = lx + this.data.offsetX, wz = lz + this.data.offsetZ;
		const cx = floor( wx / CHUNK_W ), cz = floor( wz / CHUNK_W );
		const ch = this.chunksMap.get( `${ cx },${ cz }` );
		if ( ! ch || ch.empty || ! ch.baseGrid ) return false;
		const bY = sampleBaseY( ch.baseGrid, ch.ox, ch.oz, wx, wz );
		const gx = clamp( ( wx - ch.ox ) / VS, 0, NX_C - 1.001 ) | 0;
		const gz = clamp( ( wz - ch.oz ) / VS, 0, NZ_C - 1.001 ) | 0;
		const sm = ch.baseGrid[ ( gx + NX_C * gz ) * 2 + 1 ];
		return bY < - 2.35 && sm > 0.35;

	}

	resolveSwim( pos, vel, radius = 0.48 ) {

		if ( pos.y > - 1.4 || ! this.ownsFloorAt( pos.x, pos.z ) ) return;
		for ( let k = 0; k < 3; k ++ ) {
			CS[ 0 ] = this.sampleWorldSD( pos.x, pos.y, pos.z );
			const s = CS[ 0 ] + radius;
			if ( s <= 0 ) break;
			for ( let j = 1; j < 7; j ++ ) {
				CS[ j ] = this.sampleWorldSD( pos.x + CE[ j * 3 ], pos.y + CE[ j * 3 + 1 ], pos.z + CE[ j * 3 + 2 ] );
			}
			let gx = CS[ 1 ] - CS[ 2 ], gy = CS[ 3 ] - CS[ 4 ], gz = CS[ 5 ] - CS[ 6 ];
			const l = sqrt( gx * gx + gy * gy + gz * gz );
			if ( l < 0.075 ) break;
			gx /= l; gy /= l; gz /= l;
			pos.x -= gx * s; pos.y -= gy * s; pos.z -= gz * s;
			const vn = vel.x * gx + vel.y * gy + vel.z * gz;
			if ( vn > 0 ) { vel.x -= gx * vn; vel.y -= gy * vn; vel.z -= gz * vn; }
		}

	}

}
