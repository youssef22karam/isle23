			for ( const horizon of this.horizons.values() ) horizon.rebase();

			// translate every local-space state by -delta
			const sub = ( v ) => { v.x -= dx; v.z -= dz; };
			sub( this.player.position );
			sub( this.camera.position );
			sub( this.boatCtl.position );
			sub( this.boatCtl.mooring.anchor );
			if ( this.boatCtl.bowWorld ) sub( this.boatCtl.bowWorld );
			if ( this.boatCtl.sternWorld ) sub( this.boatCtl.sternWorld );
			sub( this.lookCam.target );
			sub( this.lookCam.pos );
			this.boatCtl.apply(); // re-sync the model group to the shifted physics state
			this.recentreShoreSim();
			this.rebuildBreakers();
			hideLoader();

		} finally {

			this.shifting = false;

		}

	}

	// push the refilled window into the EXISTING TerrainGPU textures (the
	// terrain mesh, water and shore shaders all sample these — no material
	// or mesh rebuild needed; Terrain's CDLOD bounds read the provider live)
	refreshTerrainGPU() {

		const tg = this.terrainGPU, data = this.data;
		tg.heightTexture.upload( packHeightsInland( data ) );
		const maps = bakeTerrainMaps( data );
		tg.normalTexture.upload( maps.normal );
		generateMipmaps( tg.normalTexture );
		tg.splatTexture.upload( maps.splat );
		generateMipmaps( tg.splatTexture );
		const sh = buildShadowHeights( data, 4 );
		sh.levels.forEach( ( l, i ) => tg.shadowHeightTexture.upload( l.data, { mip: i, width: l.width, height: l.height } ) );
		tg.shadowTexel = sh.texel;
		tg.maxHeight = sh.maxHeight;
		tg.setShoreField( computeShoreField( data, { res: 512, swellDir: [ WORLD.swellDir.x, WORLD.swellDir.y ] } ) );

	}

	recentreShoreSim() {

		const c = this.player.position;
		const size = this.shoreSim.uSize.value;
		this.shoreSim.uMin.value.set( c.x - size / 2, c.z - size / 2 );
		this.shore.buildDirTexture( { min: new Vector2( c.x - size / 2, c.z - size / 2 ), size } );

	}

	// Keep the surf-sim window centred near the player: the window's edge
	// is where the sim's treatment of the water ends, so it must never
	// sit in the shallows being looked at (at the old fixed 560 m window
	// it drew a hard rectangle in the spawn bay — see the ShoreSim
	// construction note). Recentring restarts the foam state (it rebuilds
	// within a few seconds of surf) and rebuilds the direction texture;
	// the 200 m deadband keeps that rare. Runs on the 0.5 s check tick.
	updateFFT( dt ) {

		// The ocean FFT is the fixed cost of every frame (4 cascades of 256 x 256: spectrum, row and column transforms,
		// mip chains). Under the water only the underside of the waves is seen, so it runs every 3rd frame there, on
		// Light every 2nd above it. It is given the time since its last run, so the waves keep their speed.
		const every = this._under ? 3 : ( this.profile.fftEvery || 1 );
		this._fftAcc = ( this._fftAcc || 0 ) + dt;
		this._fftTick = ( this._fftTick || 0 ) + 1;
		if ( this._fftTick >= every || ! this._fftPrimed ) {

			this._fftPrimed = true;
			this.fft.update( this._fftAcc );
			this._fftAcc = 0;
			this._fftTick = 0;

		}

	}

	// Twice a second: which background simulations have anything to do. Land within the shore simulation's reach
	// (its box is 1200 m), and the distance to the nearest breaker station of the home beach.
	updateActivity() {

		const cam = this.camera.position, data = this.data;
		let land = data.heightAt( cam.x, cam.z ) > - 0.2;
		for ( let r = 60; r <= 640 && ! land; r += r < 200 ? 100 : 160 ) {

			const n = Math.max( 12, Math.round( r / 24 ) );
			for ( let k = 0; k < n; k ++ ) {

				const a = ( k / n ) * Math.PI * 2 + r;
				if ( data.heightAt( cam.x + Math.cos( a ) * r, cam.z + Math.sin( a ) * r ) > - 0.2 ) { land = true; break; }

			}

		}
		this._shoreLand = land;
		let d2 = Infinity;
		const b = this.breakers, st = b && b.stationData;
		if ( st && b.NS > 1 ) {

			for ( let i = 0; i < b.NS; i += 4 ) {

				const dx = st[ i * 4 ] - cam.x, dz = st[ i * 4 + 1 ] - cam.z;
				const d = dx * dx + dz * dz;
				if ( d < d2 ) d2 = d;

			}

		}
		this._brkDist = Math.sqrt( d2 );

	}

	maybeFollowShoreSim() {

		if ( ! this.shoreSim || this.shifting ) return;
		const size = this.shoreSim.uSize.value;
		const cx = this.shoreSim.uMin.value.x + size / 2;
		const cz = this.shoreSim.uMin.value.y + size / 2;
		const p = this.player.position;
		if ( Math.hypot( p.x - cx, p.z - cz ) > 200 ) this.recentreShoreSim();

	}

	rebuildBreakers() {

		const old = this.breakers;
		this.scene.remove( old.mesh );
		this.breakers = new Breakers( this.renderer, { surface: this.surface, shore: this.shore, terrainData: this.data, sky: this.sky, spray: this.spray, clouds: this.clouds } );
		this.scene.add( this.breakers.mesh );

	}

	// ------------------------------------------------------------ sun (the game's own wiring, from App.js)
	updateSun() {

		const s = this.settings;
		const dir = sunDirectionFromTime( s.timeOfDay ).applyAxisAngle( _up, MathUtils.degToRad( s.sunAzimuth || 0 ) );
		this.atmosphere.sunDir.value.copy( dir );
		const night = MathUtils.smoothstep( - dir.y, 0.02, 0.18 );
		G.night.value = night;
		this.sky.starIntensity.value = night;
		const moon = new Vector3( - dir.x, Math.abs( dir.y ) * 0.8 + 0.25, - dir.z ).normalize();
		this.sky.moonDir.value.copy( moon );
		const light = dir.y > - 0.07 ? dir : moon;
		G.sunDir.value.copy( light );

	}

	applyAtmosphereReadback() {

		const a = this.atmosphere;
		if ( ! a.sunTransmittance ) return;
		const sunTrue = a.sunDir.value;
		const sunUp = sunTrue.y > - 0.07;
		const T = a.sunTransmittance;
		const horizonFade = MathUtils.smoothstep( sunTrue.y, - 0.03, 0.02 );
		let c;
		if ( sunUp ) c = new Color( T[ 0 ], T[ 1 ], T[ 2 ] ).multiplyScalar( SUN_ILLUMINANCE * horizonFade );
		else c = new Color( 0.6, 0.7, 1.0 ).multiplyScalar( 0.12 * G.night.value );
		G.sunColor.value.copy( c );
		const irr = a.skyIrradiance;
		const nightAmb = 0.012 * G.night.value;
		G.skyIrradiance.value.setRGB( irr[ 0 ] + nightAmb * 0.6, irr[ 1 ] + nightAmb * 0.7, irr[ 2 ] + nightAmb );
		G.horizonColor.value.setRGB( a.horizon[ 0 ], a.horizon[ 1 ], a.horizon[ 2 ] );

	}

	// ------------------------------------------------------------ frame (order follows App._frame)
	frame( dt ) {

		const { engine, camera } = this;
		GPU.beginFrame();
		FrameUniforms.fields.frameIndex.value = GPU.frame;
		G.dt.value = dt;
		G.time.value += dt;
		this.envControls.advanceTime( dt ); // the day/night cycle (wraps at 24 h)

		// boat physics first so the cameras follow this frame's pose (App.js)
		this.boatCtl.update( dt );
		this.boatSpray.update( dt );
		if ( this.mode === 'look' ) {

			const target = this.player.mode === 'boat' || this.player.mode === 'deck' ? this.boat.group.position : this.player.position;
			this.lookCam.update( dt, target, camera, ( x, z ) => this.data.heightAt( x, z ) );

		} else {

			this.player.update( dt );
			this.applyStickSpeedCap();

		}
		this.input.endFrame();
		this._under = G.cameraUnderwater.value > 0.5;

		this.updateSun();
		this.atmosphere.update( dt, camera.position.y );
		this.applyAtmosphereReadback();

		this.updateFFT( dt );
		this.seaDetail.update( dt );
		this.query.setCamera( camera.position.x, camera.position.z );
		this.boatCtl.queueQueries();
		this.query.update();
		if ( this.query.cpuValid ) {

			const h0 = this.query.cpu[ 0 ];
			const h = Number.isFinite( h0 ) ? h0 : this.camWaterH;
			this.camWaterH = h;
			G.cameraWaterHeight.value = h;
			G.cameraUnderwater.value = camera.position.y < h ? 1 : 0;

		}
		if ( this.caustics ) this.caustics.update();
		// the shore simulation only has work with land within its 1200 m box, and only matters above the water
		if ( this._shoreLand !== false && ! this._under ) this._shoreHold = 6; else this._shoreHold = ( this._shoreHold ?? 6 ) - dt;
		if ( this._shoreHold > 0 ) this.shoreSim.update();
		if ( this.underwaterLighting ) this.underwaterLighting.update( camera );
		this.freshwater.update( dt, camera, this.camWaterH, this.shifting );
		if ( this.rocks ) this.rocks.update( dt, camera, this.shifting );
		if ( this.flora ) this.flora.update( dt, camera, this.shifting );
		if ( this.marine ) this.marine.update( dt, camera, this.shifting );
		if ( this.marineAudio ) this.marineAudio.update( dt, camera.position, this.freshwater.under, this.freshwater.kind === 'sea', this.freshwater.depth );
		if ( this.airMotes ) this.airMotes.update( dt, camera, this.camWaterH );
		// breakers: only the home beach has stations; nothing to do (or draw) far from it. The spray only runs while
		// something feeds it (boat, breakers in range) and for the few seconds its last drops need to fall.
		const brkD = this._brkDist ?? 0, brkNear = brkD < 700;
		if ( brkNear ) this.breakers.update( camera );
		if ( this.breakers.NS > 1 && this.breakers.mesh ) this.breakers.mesh.visible = brkNear;
		const sp = this.spray;
		if ( sp.nReq > 0 || sp.nReqParticles > 0 || brkD < 320 ) this._sprayHold = 3.5; else this._sprayHold = ( this._sprayHold ?? 3.5 ) - dt;
		if ( this._sprayHold > 0 ) sp.update();
		if ( sp.mesh ) sp.mesh.visible = this._sprayHold > 0;
		if ( this.clouds ) {

			// under the water the sky is a small disc seen through the surface: the cheap panorama is enough there
			this.clouds.viewSteps.value = this._under ? 0 : ( this.profile.cloudSteps ?? 8 );
			this.clouds.update( dt, camera );

		}
		if ( this.environment && ( ! this._under || ! this.environment.primed ) ) this.environment.update( dt );
		this.oceanLOD.update( camera );
		this.terrain.update( camera );
		for ( const horizon of this.horizons.values() ) horizon.update( camera );
		this.boat.update( dt );

		// HUD state + the endless world
		const uiMode = this.mode === 'look' ? 'look' : this.player.mode;
		this.hud.setState( uiMode, this.mode === 'look' ? null : this.player.prompt, {
			kn: this.boatCtl.velocity.length() * 1.94384,
			throttle: this.boatCtl.throttle,
		} );
		this.hud.setEnvTime( this.settings.timeOfDay );
		this._shiftCheckT -= dt;
		if ( this._shiftCheckT <= 0 ) { this._shiftCheckT = 0.5; this.maybeShift(); this.maybeFollowShoreSim(); this.updateActivity(); }

		setFrameCamera( camera, engine.width, engine.height );
		this.shadows.render( this.scene, engine.meshRenderer, this.shadows.update( camera, G.sunDir.value ) );
		if ( this.marine ) this.marine.prepareRender( GPU.getEncoder(), camera );
		this.sceneRenderer.render();
		if ( ( GPU.frame & 31 ) === 0 && this.hud.isOpen() ) {

			// the kelp world issues draws of its own, outside the renderer's count
			if ( this.marine ) this.renderer.stats.draws += this.marine.drawCalls;
			this.hud.setStats( this.renderer.stats );

		} // the menu's read-out
		const view = GPU.context.getCurrentTexture().createView();
		this.present.render( { colorViews: [ view ], clear: [ 0, 0, 0, 1 ] } );
		GPU.submit();

		// Update FPS counter ~4 times per second using wall-clock performance.now()
		const now = performance.now();
		this._fpsFrames ++;
		if ( this._fpsLastT === 0 ) this._fpsLastT = now;
		const elapsed = now - this._fpsLastT;
		if ( elapsed >= 250 ) {

			const fps = ( this._fpsFrames * 1000 ) / elapsed;
			const ms = elapsed / this._fpsFrames;
			if ( this.hud ) this.hud.setFPS( fps, ms );
			this._fpsLastT = now;
			this._fpsFrames = 0;

		}

	}

	// island29's analog rule — speed follows the push. tidewater's Player
	// reads boolean keys, so after its update we cap the walker's horizontal
	// speed at the stick's fraction of the mode's full speed (direction and
	// physics are untouched; desktop keys never trigger this).
	applyStickSpeedCap() {

		const f = this.input;
		if ( ! f.stickActive || f.stickMag >= 0.97 ) return;
		const p = this.player;
		if ( p.mode !== 'walk' && p.mode !== 'swim' ) return;
		const run = f.down( 'ShiftLeft' ) || f.down( 'ShiftRight' );
		const full = p.mode === 'swim' ? ( ! p.floating ? ( run ? 12.5 : 4.8 ) : 2.9 ) : run ? 6.2 : 3.0; // Player's own speed constants
		const cap = full * f.stickMag;
		const hs = Math.hypot( p.velocity.x, p.velocity.z );
		if ( hs > cap && hs > 1e-4 ) {

			const s = cap / hs;
			p.velocity.x *= s;
			p.velocity.z *= s;

		}

	}

}

// ---------------------------------------------------------------- boot helpers
function nextFrame() {

	return new Promise( ( r ) => requestAnimationFrame( r ) );

}
function showLoader( msg ) {

	const l = document.getElementById( 'loader' );
	if ( l ) { l.style.display = ''; document.getElementById( 'loader-text' ).textContent = msg; }

}
function hideLoader() {

	const l = document.getElementById( 'loader' );
	if ( l ) l.style.display = 'none';

}

const loaderText = document.getElementById( 'loader-text' );
const app = new IslandsApp( document.getElementById( 'app' ) );
window.__islands = app;
installExplore( app, { showLoader, hideLoader, nextFrame } );
app.init( ( msg ) => { if ( loaderText ) loaderText.textContent = msg; } ).then( () => {

	hideLoader();
	app.ready = true;
	window.dispatchEvent( new CustomEvent( 'isle:ready' ) );

} ).catch( ( err ) => {

	console.error( err );
	app.failed = err && err.message ? err.message : String( err );
	window.dispatchEvent( new CustomEvent( 'isle:failed' ) );
	if ( loaderText ) {

		const msg = err && err.message ? err.message : String( err );
		const gpuFailure = ! navigator.gpu || /webgpu|adapter/i.test( msg );
		loaderText.innerHTML = 'Could not start.<br>' + msg +
			( gpuFailure ? '<br><br>This experience needs WebGPU (a recent Chrome/Edge, or Safari 26+).' : '' );
		loaderText.style.color = '#ffb4a2';

	}

} );
