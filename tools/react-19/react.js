const reactRuntime = require( 'react' );
const { warnCompat } = require( './warn-compat' );

const SECRET_INTERNALS_KEY =
	'__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED';

// React 17/18 tag their elements with `react.element`, while React 19 uses
// `react.transitional.element`.
const LEGACY_ELEMENT_TYPE = Symbol.for( 'react.element' );

// Polyfill React 18 internals for older versions of `react/jsx-runtime`.
const secretInternals = {
	ReactCurrentOwner: { current: null },
	ReactCurrentDispatcher: { current: null },
	ReactDebugCurrentFrame: {
		setExtraStackFrame() {
			warnCompat(
				'react-secret-internals-setExtraStackFrame',
				`\`${ SECRET_INTERNALS_KEY }.ReactDebugCurrentFrame.setExtraStackFrame\` was removed in React 19 and is a no-op compatibility shim.`
			);
		},
		getStackAddendum() {
			warnCompat(
				'react-secret-internals-getStackAddendum',
				`\`${ SECRET_INTERNALS_KEY }.ReactDebugCurrentFrame.getStackAddendum\` was removed in React 19 and is a no-op compatibility shim.`
			);
			return '';
		},
	},
};

/**
 * Clones an element, preserving the element shape of the runtime that created
 * the original. React 19 tags every clone it builds as one of its own elements,
 * which the older runtime that created a legacy element would then reject, since
 * its `isValidElement` only knows the legacy tag. So a clone of a legacy element
 * is rebuilt in the legacy shape.
 *
 * @param {Object} element Element to clone.
 * @param {...any} args    Config and children, forwarded to React unchanged.
 *                         React decides how to apply children from the number
 *                         of arguments it receives.
 *
 * @return {Object} The cloned element.
 */
function cloneElement( element, ...args ) {
	const clone = reactRuntime.cloneElement( element, ...args );

	if ( element?.$$typeof !== LEGACY_ELEMENT_TYPE ) {
		return clone;
	}

	warnCompat(
		'clone-legacy-element',
		'An element created by an older React runtime (React 17/18) was passed to `React.cloneElement`, and the clone was given the legacy element shape by a compatibility polyfill. This usually means a bundled package ships its own React; align it with React 19.'
	);

	// The shapes differ in where the ref lives: React 19 keeps it in `props`,
	// while React 17/18 keep it on the element and never in `props`. So a ref
	// passed to `cloneElement` arrives in the clone's props and has to be moved
	// back onto the element; otherwise the original element's ref carries over.
	let { props } = clone;
	let ref = props.ref;
	if ( ref === undefined ) {
		ref = element.ref;
	} else {
		// Copy lazily, since React freezes props in development builds.
		props = { ...props };
		delete props.ref;
	}

	return {
		$$typeof: LEGACY_ELEMENT_TYPE,
		type: clone.type,
		key: clone.key,
		// React DOM 17/18 read anything that is neither `null` nor a function
		// nor an object as a string ref, so an absent ref must be `null`.
		ref: ref ?? null,
		props,
		_owner: element._owner,
	};
}

const react = { ...reactRuntime, cloneElement };

Object.defineProperty( react, SECRET_INTERNALS_KEY, {
	enumerable: true,
	configurable: true,
	get() {
		warnCompat(
			'react-secret-internals',
			`Accessing \`${ SECRET_INTERNALS_KEY }\` was removed in React 19 and is provided by a compatibility shim.`
		);
		return secretInternals;
	},
} );

module.exports = react;
