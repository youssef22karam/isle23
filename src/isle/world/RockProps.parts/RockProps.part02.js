		layer.geometry.instanceCount = layer.n;
		layer.mesh.visible = total > 0;
		if ( total === 0 ) return;
		if ( Array.isArray( layer.buffer.updateRanges ) ) {

			layer.buffer.updateRanges.length = 0;
			layer.buffer.updateRanges.push( { start: 0, count: total * ROCK_RECORD } );

		}
		layer.buffer.needsUpdate = true;

	}

	// What of a layer one pass draws (called for every pass, with that pass's camera): the runs of instances
	// whose cells reach into the camera's frustum. In the shadow passes a caster with a far twin is drawn in full
	// detail in the near cascades and by its twin in the last one.
	_runs( layer, camera ) {

		if ( ! camera || ! camera.projectionMatrix || ! camera.matrixWorldInverse ) return null; // no view to cull by: drawn whole
		let spans = layer.spans;
		if ( camera.isShadowCamera ) {

			const farCascade = camera.cascadeCount > 1 && camera.cascadeIndex === camera.cascadeCount - 1;
			if ( layer.lodOf ) {

				if ( ! farCascade ) return NO_RUNS;
				spans = layer.tailSpans;

			} else if ( layer.twin && farCascade ) return NO_RUNS;

		}

		if ( ! spans.length ) return NO_RUNS;
		// While the island loads every layer is drawn once in full, whatever the view: its pipeline is then compiled
		// behind the loading screen (as it always was) and not when the rock first comes into sight.
		if ( CullState.drawWhole ) {

			const whole = layer.whole || ( layer.whole = [ 0, 0 ] );
			whole[ 0 ] = spans[ 1 ];
			whole[ 1 ] = spans[ spans.length - 2 ] + spans[ spans.length - 1 ] - spans[ 1 ];
			return whole;

		}

		const view = this.cull.view( camera );
		return visibleRuns( spans, layer.cells, view, layer.runs[ view.slot ] || ( layer.runs[ view.slot ] = [] ), layer.gap );

	}

	_activeCells( cells, cellSize, radius, ccx, ccz, vx, vz ) {

		const d = this.data;
		const n = Math.ceil( ( radius + cellSize ) / cellSize );
		const list = [];
		for ( let dz = - n; dz <= n; dz ++ ) {

			for ( let dx = - n; dx <= n; dx ++ ) {

				const cx = ccx + dx, cz = ccz + dz;
				const cell = cells.get( cx + ',' + cz );
				if ( ! cell || cell.empty ) continue;
				const dist = Math.hypot( ( cx + 0.5 ) * cellSize - vx, ( cz + 0.5 ) * cellSize - vz );
				if ( dist > radius + cellSize * 0.75 ) continue;
				const bx = cx * cellSize - d.offsetX, bz = cz * cellSize - d.offsetZ;
				list.push( { cell, dist, bx, bz, mx: bx + cellSize * 0.5, mz: bz + cellSize * 0.5, jobs: [] } );

			}

		}

		return list.sort( ( a, b ) => a.dist - b.dist );

	}

	_rebuildRocks( vx, vz ) {

		this._microDirty = false;
		const d = this.data, t = this.tier, L = this.layers;
		const keys = [ 'boulder0', 'boulder1', 'boulder2', 'boulderLod0', 'boulderLod1', 'boulderLod2' ];
		this._resetLayers( keys );
		const near = this._activeCells( this.microCells, MICRO_CELL, t.microRadius, this._microCX, this._microCZ, vx, vz );

		for ( const c of near ) {

			for ( let i = 0; i < 3; i ++ ) {

				this._take( c, L[ 'boulder' + i ], c.cell[ 'boulder' + i ] );

			}

		}
		this._writeCells( near, this.microSet, MICRO_CELL, vx - d.offsetX, vz - d.offsetZ );
		for ( const k of keys ) this._uploadLayer( L[ k ] );

	}

	warm( cameraPos, budgetMs = 130 ) {

		const fakeCam = { position: cameraPos, matrixWorld: { elements: [ 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1 ] } };
		this.update( 0, fakeCam, false, budgetMs );

	}

	update( dt, camera, shifting = false, budgetMs = 2.0 ) {

		const U = this.params.fields;
		U.camPos.value.copy( camera.position );

		if ( shifting ) return;

		const d = this.data, t = this.tier;
		const vx = camera.position.x + d.offsetX;
		const vz = camera.position.z + d.offsetZ;
		const offsetMoved = d.offsetX !== this._ox || d.offsetZ !== this._oz;
		if ( offsetMoved ) {

			this._ox = d.offsetX;
			this._oz = d.offsetZ;
			this._microDirty = true;

		}

		// Queue scatter cells
		const ucx = Math.floor( vx / MICRO_CELL ), ucz = Math.floor( vz / MICRO_CELL );
		if ( ucx !== this._microCX || ucz !== this._microCZ ) {

			this._microCX = ucx;
			this._microCZ = ucz;
			this._microDirty = true;
			const n = Math.ceil( ( t.microRadius + MICRO_CELL ) / MICRO_CELL );
			this.microQueue.length = 0;
			for ( let dz = - n; dz <= n; dz ++ ) {

				for ( let dx = - n; dx <= n; dx ++ ) {

					if ( Math.hypot( dx, dz ) * MICRO_CELL > t.microRadius + MICRO_CELL ) continue;
					const key = ( ucx + dx ) + ',' + ( ucz + dz );
					if ( ! this.microCells.has( key ) ) this.microQueue.push( [ ucx + dx, ucz + dz, dx * dx + dz * dz ] );

				}

			}
			this.microQueue.sort( ( a, b ) => a[ 2 ] - b[ 2 ] );
			if ( this.microCells.size > 900 ) {

				for ( const key of this.microCells.keys() ) {

					const [ x, z ] = key.split( ',' ).map( Number );
					if ( Math.abs( x - ucx ) > n + 6 || Math.abs( z - ucz ) > n + 6 ) this.microCells.delete( key );

				}

			}

		}

		const t0 = performance.now();
		while ( this.microQueue.length && performance.now() - t0 < budgetMs ) {

			const [ cx, cz ] = this.microQueue.shift();
			const cell = this._generateRockCell( cx, cz );
			this.microCells.set( cx + ',' + cz, cell );
			if ( ! cell.empty ) this._microDirty = true;

		}

		this._tick = ( this._tick + 1 ) & 3;
		if ( this._microDirty && ( ! this.microQueue.length || this._tick === 2 || offsetMoved ) ) this._rebuildRocks( vx, vz );

	}

}
