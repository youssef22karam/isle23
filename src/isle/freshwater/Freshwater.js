// Fresh water from the inside: the kelp, weed and lilies of the lakes, rivers and wetlands, the beds they stand
// on, and the look of the water around the eye when it goes under - all of it part of the island itself, drawn
// by the island's own renderer in the island's own frame. There is no other screen and nothing is loaded.
//
//   Growth.js          what grows where, as long as the water over it is deep
//   WeedMotion.js      how the water moves it: one swell for the whole water, the current, eddies
//   BedProps.js        the furniture of the bed, sculpted: rocks, slabs, stones, pebbles, mussels, wood, tufts
//   BedScatter.js      where it lies;   PropMaterial.js  what it looks like
//   BedShading.js      the ground of each kind of bed (given to the terrain: see createFreshBed)
//   FreshLight.js      the net of light the surface draws on all of it
//   UnderwaterView.js  the water between the eye and what it sees: its colour, its glow, shafts of sun
//   Motes.js           specks adrift in it and bubbles rising from the bed
//   Shoal.js           shoals of small fish
//
// This file joins them to the running island: it works out which water the eye is in (lake, river, wetland or
// the open sea) and hands each part that water's optics and manner every frame, eased from one to the next so
// swimming out of a river into a lake is no jump.
import { G } from '../core/Globals.js';
import { INLAND_OPTICS, INLAND_DIVE } from '../islands/InlandWater.js';
import { sampleIslandField } from '../islands/IslandGen.js';
import { Growth, ENV_OF } from './Growth.js';
import { Motes } from './Motes.js';
import { Shoal } from './Shoal.js';
import { UnderwaterView } from './UnderwaterView.js';
export { createFreshBed } from './BedShading.js';
const KINDS = [ 'lake', 'river', 'swamp' ];
// The manner of each water from inside it: how brightly it glows with scattered light, how strongly shafts of
// sun stand in it, how thick it is with specks and their colour, how fast it carries them (metres a second), and
// how much of its murk it keeps for an eye that is in it.
const LOOK = {
	sea: { glow: 1.45, shafts: 1.75, thick: 0.34, speck: [ 0.88, 1.0, 0.98 ], run: 0.05, clear: 1.0 },
	lake: { glow: 3.0, shafts: 1.5, thick: 0.55, speck: [ 0.85, 1.0, 0.9 ], run: 0.06, clear: INLAND_DIVE.lake },
	river: { glow: 2.4, shafts: 1.1, thick: 0.85, speck: [ 1.0, 0.92, 0.7 ], run: 0.5, clear: INLAND_DIVE.river },
	swamp: { glow: 4.2, shafts: 1.35, thick: 0.85, speck: [ 0.92, 0.82, 0.55 ], run: 0.02, clear: INLAND_DIVE.swamp },
};
// Crystal-clear turquoise ocean underwater optics (used strictly when underwater in the sea; surface WaterMaterial is untouched)
const SEA_DIVE_OPTICS = {
	absorb: [ 0.0062, 0.0021, 0.0014 ],
	scatter: [ 0.0009, 0.0026, 0.0040 ],
};
const STEPS = { high: 10, balanced: 8, light: 6 };
const SPECKS = { high: 6000, balanced: 4500, light: 2500 };
export class Freshwater {
	constructor( { scene, data, terrainGPU = null, sceneRenderer, quality = 'balanced' } ) {
		this.data = data;
		// the way a river runs, from the island generator's own flow field
		const riverFlow = ( vx, vz ) => {
			const desc = data.descriptorAt ? data.descriptorAt( vx, vz ) : null;
			const grid = desc && data.gridFor ? data.gridFor( desc ) : null;
			if ( ! grid || ! grid.flowX || ! grid.flowZ ) return null;
			const fx = sampleIslandField( grid, grid.flowX, vx - desc.cx, vz - desc.cz ), fz = sampleIslandField( grid, grid.flowZ, vx - desc.cx, vz - desc.cz );
			return Number.isFinite( fx ) && Number.isFinite( fz ) ? [ fx, fz ] : null;
		};
		this.growth = new Growth( { scene, data, quality, riverFlow } );
		this.motes = new Motes( { scene, terrain: terrainGPU, count: SPECKS[ quality ] || SPECKS.balanced } );
		this.shoal = new Shoal( { scene, terrain: terrainGPU, each: quality === 'light' ? 14 : 22 } );
		this.view = new UnderwaterView( { sceneRenderer, steps: STEPS[ quality ] || STEPS.balanced } );
		this.body = [ 0, 0, 0 ]; // how much lake, river and marsh the eye is in, eased
		this.kind = 'sea';
		this.under = false;
		this.depth = 0;
		this.dread = 0; // 0..1 brooding wetland atmosphere factor (mist, gloom, overcast veil)
		this.flow = [ 0, 0 ];
		this._flowT = 0;
	}
	// the last pass of the frame: presents the scene, through the water when the eye is under it
	get present() {
		return this.view.present;
	}
	// how much of each fresh water lies round a point of the window: the kind at the point and a few steps about it
	_bodyAt( x, z ) {
		const d = this.data, w = [ 0, 0, 0 ];
		for ( const [ dx, dz ] of [ [ 0, 0 ], [ 3, 0 ], [ - 3, 0 ], [ 0, 3 ], [ 0, - 3 ] ] ) {
			const e = this.growth.envAt( x + dx, z + dz );
			if ( e >= 0 && d.heightAt( x + dx, z + dz ) < 0 ) w[ e ] += 0.2;
		}
		return w;
	}
	// how deeply the camera sits inside or bordering a wetland/swamp (works on banks, hummocks, boats, and water)
	_wetlandAt( x, z ) {
		const d = this.data;
		if ( ! d.fSwamp || ! d.fBody ) return 0;
		const res = d.res, origin = d.origin, texel = d.texel;
		let sum = 0, wSum = 0;
		const taps = [
			[ 0, 0, 2.2 ],
			[ 14, 0, 1.0 ], [ - 14, 0, 1.0 ], [ 0, 14, 1.0 ], [ 0, - 14, 1.0 ],
			[ 28, 28, 0.7 ], [ - 28, 28, 0.7 ], [ 28, - 28, 0.7 ], [ - 28, - 28, 0.7 ],
		];
		for ( let t = 0; t < taps.length; t ++ ) {
			const i = Math.floor( ( x + taps[ t ][ 0 ] - origin ) / texel );
			const j = Math.floor( ( z + taps[ t ][ 1 ] - origin ) / texel );
			if ( i < 0 || j < 0 || i >= res || j >= res ) continue;
			const k = j * res + i;
			const sw = Math.max( d.fSwamp[ k ], d.fBody[ k ] === 5 ? 0.95 : 0 );
			sum += sw * taps[ t ][ 2 ];
			wSum += taps[ t ][ 2 ];
		}
		if ( wSum <= 0 ) return 0;
		const v = sum / wSum;
		// Smoothly ramp dread from 0 at wetland outskirts (0.10) to full 1.0 deep inside (0.48+)
		const u = Math.min( 1, Math.max( 0, ( v - 0.1 ) / 0.38 ) );
		return u * u * ( 3 - 2 * u );
	}
	// camera: where the eye is. waterH: the height of the water's surface over it. moving: the world's window is
	// being moved under the swimmer (the floating origin: its offset has changed but its ground is not yet filled
	// in), so nothing may be grown from it this frame.
	update( dt, camera, waterH, moving = false ) {
		const p = camera.position, b = this.body;
		const now = this._bodyAt( p.x, p.z );
		const ease = 1 - Math.exp( - dt * 3 );
		for ( let i = 0; i < 3; i ++ ) b[ i ] += ( now[ i ] - b[ i ] ) * ease;
		const fresh = Math.min( 1, b[ 0 ] + b[ 1 ] + b[ 2 ] ), sea = 1 - fresh, sum = Math.max( b[ 0 ] + b[ 1 ] + b[ 2 ], 1e-3 );
		const top = b.indexOf( Math.max( b[ 0 ], b[ 1 ], b[ 2 ] ) );
		this.kind = fresh > 0.5 ? KINDS[ top ] : 'sea';
		// the optics of this water: crystal-clear turquoise in the sea, turned toward the lake's, river's or marsh's inland
		const sigA = [ SEA_DIVE_OPTICS.absorb[ 0 ], SEA_DIVE_OPTICS.absorb[ 1 ], SEA_DIVE_OPTICS.absorb[ 2 ] ];
		const sigS = [ SEA_DIVE_OPTICS.scatter[ 0 ], SEA_DIVE_OPTICS.scatter[ 1 ], SEA_DIVE_OPTICS.scatter[ 2 ] ];
		for ( let c = 0; c < 3; c ++ ) {
			let a = 0, s = 0;
			for ( let i = 0; i < 3; i ++ ) {
				a += INLAND_OPTICS[ KINDS[ i ] ].absorb[ c ] * b[ i ] / sum;
				s += INLAND_OPTICS[ KINDS[ i ] ].scatter[ c ] * b[ i ] / sum;
			}
			sigA[ c ] += ( a - sigA[ c ] ) * fresh;
			sigS[ c ] += ( s - sigS[ c ] ) * fresh;
		}
		const of = ( get ) => get( LOOK.sea ) * sea + ( get( LOOK.lake ) * b[ 0 ] + get( LOOK.river ) * b[ 1 ] + get( LOOK.swamp ) * b[ 2 ] ) / sum * fresh;
		// an eye in the water is given a clearer water of the same colour (InlandWater's INLAND_DIVE)
		const clear = of( ( l ) => l.clear );
		for ( let c = 0; c < 3; c ++ ) {

			sigA[ c ] *= clear;
			sigS[ c ] *= clear;

		}
		const wantDread = moving ? this.dread : this._wetlandAt( p.x, p.z );
		this.dread += ( wantDread - this.dread ) * ( 1 - Math.exp( - dt * 1.8 ) );
		this.under = G.cameraUnderwater.value > 0.5;
		this.depth = Math.max( 0, waterH - p.y );
		this.growth.animate( dt );
		if ( ! moving ) this.growth.update( camera );
		this.shoal.update( camera );
		this.view.update( dt, { under: this.under, depth: this.depth, sigA, sigS, glow: of( ( l ) => l.glow ), shafts: of( ( l ) => l.shafts ), dread: this.dread, seaShare: sea } );
		// the current the specks ride: looked up now and then, not every frame
		this._flowT -= dt;
		if ( this._flowT <= 0 ) {
			this._flowT = 0.4;
			const f = this.growth.flowAt( p.x + this.data.offsetX, p.z + this.data.offsetZ, fresh > 0.5 ? top : 2 );
			const m = Math.hypot( f[ 0 ], f[ 1 ] ) || 1, run = of( ( l ) => l.run );
			this.flow = [ f[ 0 ] / m * run, f[ 1 ] / m * run ];
		}
		this.motes.update( camera, {
			under: this.view.amount > 0.01,
			sigT: [ sigA[ 0 ] + sigS[ 0 ], sigA[ 1 ] + sigS[ 1 ], sigA[ 2 ] + sigS[ 2 ] ],
			tint: [ 0, 1, 2 ].map( ( c ) => of( ( l ) => l.speck[ c ] ) ),
			thick: of( ( l ) => l.thick ),
			flow: this.flow,
		} );
	}
}
export { ENV_OF };
