const { test, expect } = require( '@wordpress/e2e-test-utils-playwright' );

function generateRandomNumber() {
	return Math.round( 1 + Math.random() * ( Number.MAX_SAFE_INTEGER - 1 ) );
}

test.describe( 'Taxonomies', () => {
	test.beforeEach( async ( { admin, editor } ) => {
		await admin.createNewPost();
		await editor.openDocumentSettingsSidebar();
	} );

	test( 'should be able to open the categories panel and create a new main category', async ( {
		editor,
		page,
	} ) => {
		// Open the Document -> Categories panel.
		const panelToggle = page.getByRole( 'button', {
			name: 'Categories',
		} );

		if (
			( await panelToggle.getAttribute( 'aria-expanded' ) ) === 'false'
		) {
			await panelToggle.click();
		}

		await page
			.getByRole( 'button', {
				name: 'Add Category',
				expanded: false,
			} )
			.click();
		await page
			.getByRole( 'textbox', { name: 'New Category Name' } )
			.fill( 'z rand category 1' );
		await page.keyboard.press( 'Enter' );

		const categories = page.getByRole( 'group', { name: 'Categories' } );
		const selectedCategories = categories.getByRole( 'checkbox', {
			checked: true,
		} );
		const newCategory = categories.getByRole( 'checkbox', {
			name: 'z rand category 1',
		} );

		await expect( selectedCategories ).toHaveCount( 1 );
		await expect( newCategory ).toBeChecked();

		await editor.canvas
			.getByRole( 'textbox', { name: 'Add title' } )
			.fill( 'Hello World' );
		await editor.publishPost();
		await page.reload();

		// The category selection was persisted after the publish process.
		await expect( selectedCategories ).toHaveCount( 1 );
		await expect( newCategory ).toBeChecked();
	} );

	test( 'should be able to open the tags panel and create a new tag', async ( {
		editor,
		page,
	} ) => {
		// Open the Document -> Tags panel.
		const panelToggle = page.getByRole( 'button', {
			name: 'Tags',
		} );

		if (
			( await panelToggle.getAttribute( 'aria-expanded' ) ) === 'false'
		) {
			await panelToggle.click();
		}

		const tagName = 'tag-' + generateRandomNumber();
		// Selected tags are rendered as chips, each with a remove button.
		const tagChip = page.getByRole( 'button', {
			name: `Remove ${ tagName }`,
		} );

		await page.getByRole( 'combobox', { name: 'Add tag' } ).fill( tagName );
		await page
			.getByRole( 'option', { name: `Create: ${ tagName }` } )
			.click();

		await expect( tagChip ).toBeVisible();

		await editor.canvas
			.getByRole( 'textbox', { name: 'Add title' } )
			.fill( 'Hello World' );
		await editor.publishPost();
		await page.reload();

		await expect( tagChip ).toBeVisible();
	} );

	// See: https://github.com/WordPress/gutenberg/pull/21693.
	test( `should be able to create a new tag with ' on the name`, async ( {
		editor,
		page,
	} ) => {
		// Open the Document -> Tags panel.
		const panelToggle = page.getByRole( 'button', {
			name: 'Tags',
		} );

		if (
			( await panelToggle.getAttribute( 'aria-expanded' ) ) === 'false'
		) {
			await panelToggle.click();
		}

		const tagName = "tag'-" + generateRandomNumber();
		// The chip label is unescaped, so it matches the typed name.
		const tagChip = page.getByRole( 'button', {
			name: `Remove ${ tagName }`,
		} );

		await page.getByRole( 'combobox', { name: 'Add tag' } ).fill( tagName );
		await page
			.getByRole( 'option', { name: `Create: ${ tagName }` } )
			.click();

		await expect( tagChip ).toBeVisible();

		await editor.canvas
			.getByRole( 'textbox', { name: 'Add title' } )
			.fill( 'Hello World' );
		await editor.publishPost();
		await page.reload();

		await expect( tagChip ).toBeVisible();
	} );

	test( 'should show a new tag while it is being created and remove it when the request fails', async ( {
		page,
	} ) => {
		// Open the Document -> Tags panel.
		const panelToggle = page.getByRole( 'button', {
			name: 'Tags',
		} );

		if (
			( await panelToggle.getAttribute( 'aria-expanded' ) ) === 'false'
		) {
			await panelToggle.click();
		}

		// Hold the create request so the tag can be checked while it is still
		// in flight, then fail it.
		let failCreateRequest;
		const createRequestHeld = new Promise( ( resolve ) => {
			failCreateRequest = resolve;
		} );
		await page.route( '**/wp/v2/tags**', async ( route ) => {
			if ( route.request().method() !== 'POST' ) {
				await route.continue();
				return;
			}

			await createRequestHeld;
			await route.fulfill( {
				status: 500,
				contentType: 'application/json',
				body: JSON.stringify( {
					code: 'internal_server_error',
					message: 'The tag could not be created.',
				} ),
			} );
		} );

		const tagName = 'tag-' + generateRandomNumber();
		const tagChip = page.getByRole( 'button', {
			name: `Remove ${ tagName }`,
		} );

		await page.getByRole( 'combobox', { name: 'Add tag' } ).fill( tagName );
		await page
			.getByRole( 'option', { name: `Create: ${ tagName }` } )
			.click();

		// The tag shows before the request resolves.
		await expect( tagChip ).toBeVisible();

		failCreateRequest();

		await expect( tagChip ).toBeHidden();
		await expect( page.getByTestId( 'snackbar' ) ).toContainText(
			'The tag could not be created.'
		);
	} );
} );
