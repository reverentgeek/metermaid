// Keeps the site on the shared design tokens. When this fails, use a value from
// ../design/tokens.css. ../docs/design-system.md says which.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const read = ( path ) => readFileSync( fileURLToPath( new URL( `../${ path }`, import.meta.url ) ), "utf8" );
const templates = [ "src/index.edge", "src/updates.edge", "src/_includes/layouts/base.edge" ];

test( "every class makes CSS, and gaps are on the scale", () => {
	const css = read( "_site/css/styles.css" ).replaceAll( "\\", "" );
	const steps = [ "0", "1", "2", "3", "4", "6", "10", "20" ];
	const wrong = [];
	for ( const file of templates ) {
		for ( const [ , list ] of read( file ).matchAll( /class="([^"]*)"/g ) ) {
			for ( const name of list.split( /\s+/ ).filter( Boolean ) ) {
				const gap = name.match( /^(?:\w+:)?-?(?:[mp][trblxy]?|gap(?:-[xy])?|space-[xy])-(.+)$/ );
				if ( name !== "group" && !css.includes( `.${ name }` ) ) wrong.push( `${ file }: ${ name } makes no CSS` );
				if ( gap && gap[ 1 ] !== "auto" && !steps.includes( gap[ 1 ] ) ) wrong.push( `${ file }: ${ name } is off the scale` );
				if ( /(^|:)(text|bg|border|rounded)-\[/.test( name ) ) wrong.push( `${ file }: ${ name } is a one-off value` );
			}
		}
	}
	expect( wrong ).toEqual( [] );
} );

test( "the site's own CSS uses tokens for colors, corners and text sizes", () => {
	const css = read( "src/css/styles.css" ).replace( /\/\*[\s\S]*?\*\//g, "" );
	expect( css.match( /#[0-9a-f]{3,8}\b(?=[^{}]*;)|rgba?\(|(?:font-size|border-radius):\s*[\d.]+/gi ) ).toBeNull();
} );

for ( const [ path, width ] of [ [ "/", 1280 ], [ "/", 375 ], [ "/updates/", 375 ] ] ) {
	test( `buttons and downloads on ${ path } at ${ width }px are 48px tall and nothing scrolls sideways`, async ( { page } ) => {
		await page.setViewportSize( { width, height: 800 } );
		await page.goto( path );
		const short = await page.evaluate( () => [ ...document.querySelectorAll( ".btn, .download, header .nav-link" ) ]
			.filter( ( e ) => e.offsetHeight && e.offsetHeight < 48 ).map( ( e ) => e.textContent.trim() ) );
		expect( short ).toEqual( [] );
		expect( await page.evaluate( () => document.documentElement.scrollWidth - innerWidth ) ).toBeLessThanOrEqual( 0 );
	} );
}

test( "navigation marks the current page", async ( { page } ) => {
	await page.goto( "/updates/" );
	await expect( page.locator( "header [aria-current=page]" ) ).toHaveText( "Updates" );
	await page.goto( "/" );
	await expect( page.locator( "header [aria-current]" ) ).toHaveCount( 0 );
} );
