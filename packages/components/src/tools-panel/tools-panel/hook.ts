import clsx from 'clsx';
import {
	useCallback,
	useEffect,
	useMemo,
	useReducer,
	useState,
} from '@wordpress/element';
import styles from '../style.module.scss';
import type { WordPressComponentProps } from '../../context';
import { useContextSystem } from '../../context';
import type {
	RegisteredToolsPanelItem,
	ToolsPanelMenuItemKey,
	ToolsPanelMenuItems,
	ToolsPanelProps,
	ResetAllFilter,
} from '../types';

type PanelItemsState = {
	panelItems: RegisteredToolsPanelItem[];
	menuItemOrder: string[];
	/**
	 * Menu state that can't be read back off the items: an optional item the
	 * user has shown, or a default item flagged as customized. Anything absent
	 * here falls back to whether the item currently holds a value.
	 */
	menuItemValues: Record< string, boolean >;
};

type PanelItemsAction =
	| { type: 'REGISTER_PANEL'; item: RegisteredToolsPanelItem }
	| {
			type: 'UNREGISTER_PANEL';
			label: string;
			item?: RegisteredToolsPanelItem;
	  }
	| { type: 'UPDATE_VALUE'; label: string; value: boolean }
	| { type: 'TOGGLE_VALUE'; label: string }
	| { type: 'RESET_ALL' };

function emptyState(): PanelItemsState {
	return { panelItems: [], menuItemOrder: [], menuItemValues: {} };
}

const getMenuGroup = (
	item: RegisteredToolsPanelItem
): ToolsPanelMenuItemKey => ( item.isShownByDefault ? 'default' : 'optional' );

function panelItemsReducer(
	panelItems: RegisteredToolsPanelItem[],
	action: PanelItemsAction
) {
	switch ( action.type ) {
		case 'REGISTER_PANEL': {
			// An existing registration is replaced rather than appended, so
			// that an item moving between the default and optional groups
			// doesn't end up in the list twice.
			const existingIndex = panelItems.findIndex(
				( item ) => item.label === action.item.label
			);

			const newItems = [ ...panelItems ];
			if ( existingIndex !== -1 ) {
				newItems.splice( existingIndex, 1 );
			}
			newItems.push( action.item );
			return newItems;
		}
		case 'UNREGISTER_PANEL': {
			const index = panelItems.findIndex(
				( item ) => item.label === action.label
			);
			if ( index === -1 ) {
				return panelItems;
			}
			// A replacement may already hold this label, in which case this is
			// a late cleanup for a registration that is no longer current.
			if ( action.item && panelItems[ index ] !== action.item ) {
				return panelItems;
			}
			const newItems = [ ...panelItems ];
			newItems.splice( index, 1 );
			return newItems;
		}
		default:
			return panelItems;
	}
}

function menuItemOrderReducer(
	menuItemOrder: string[],
	action: PanelItemsAction
) {
	switch ( action.type ) {
		case 'REGISTER_PANEL': {
			// Append-only: an item that unregisters and comes back keeps its
			// original place in the menu.
			if ( menuItemOrder.includes( action.item.label ) ) {
				return menuItemOrder;
			}
			return [ ...menuItemOrder, action.item.label ];
		}
		default:
			return menuItemOrder;
	}
}

function menuItemValuesReducer(
	state: PanelItemsState,
	action: PanelItemsAction
) {
	const values = state.menuItemValues;

	switch ( action.type ) {
		case 'UNREGISTER_PANEL': {
			// Two panels can hold an item of the same name, so intent recorded
			// against a label must not outlive the item that set it, and must
			// not be taken from whichever item holds the label now.
			if (
				! values.hasOwnProperty( action.label ) ||
				state.panelItems.some( ( { label } ) => label === action.label )
			) {
				return values;
			}
			const { [ action.label ]: unusedValue, ...rest } = values;
			return rest;
		}
		case 'UPDATE_VALUE': {
			if ( values[ action.label ] === action.value ) {
				return values;
			}
			return { ...values, [ action.label ]: action.value };
		}
		case 'TOGGLE_VALUE': {
			const item = state.panelItems.find(
				( { label } ) => label === action.label
			);
			if ( ! item ) {
				return values;
			}
			const current = values[ action.label ] ?? item.hasValue();
			return { ...values, [ action.label ]: ! current };
		}
		case 'RESET_ALL': {
			// Optional items are recorded as hidden rather than cleared, so
			// the menu reads as reset without waiting for the controls to drop
			// their values.
			//
			// Default items are cleared instead, falling back to whatever
			// value they still hold. `onDeselect` and `resetAllFilter` are
			// both optional and a panel's `resetAll` needn't know every
			// attribute, so a value can outlive the reset; recording false
			// would leave the control reading as unmodified and unresettable.
			return Object.fromEntries(
				state.panelItems
					.filter( ( item ) => ! item.isShownByDefault )
					.map( ( { label } ) => [ label, false ] )
			);
		}
		default:
			return values;
	}
}

function panelReducer( state: PanelItemsState, action: PanelItemsAction ) {
	const panelItems = panelItemsReducer( state.panelItems, action );
	const menuItemOrder = menuItemOrderReducer( state.menuItemOrder, action );
	const menuItemValues = menuItemValuesReducer(
		{ ...state, panelItems },
		action
	);

	// Items dispatch far more often than they change anything. Holding onto
	// the existing state lets React skip the render.
	if (
		panelItems === state.panelItems &&
		menuItemOrder === state.menuItemOrder &&
		menuItemValues === state.menuItemValues
	) {
		return state;
	}

	return { panelItems, menuItemOrder, menuItemValues };
}

function resetAllFiltersReducer(
	filters: ResetAllFilter[],
	action: { type: 'REGISTER' | 'UNREGISTER'; filter: ResetAllFilter }
) {
	switch ( action.type ) {
		case 'REGISTER':
			return [ ...filters, action.filter ];
		case 'UNREGISTER':
			return filters.filter( ( f ) => f !== action.filter );
		default:
			return filters;
	}
}

const isMenuItemTypeEmpty = (
	obj: ToolsPanelMenuItems[ ToolsPanelMenuItemKey ]
) => Object.keys( obj ).length === 0;

export function useToolsPanel(
	props: WordPressComponentProps< ToolsPanelProps, 'div' >
) {
	const {
		className,
		headingLevel = 2,
		resetAll,
		panelId,
		hasInnerWrapper = false,
		shouldRenderPlaceholderItems = false,
		__experimentalFirstVisibleItemClass,
		__experimentalLastVisibleItemClass,
		...otherProps
	} = useContextSystem( props, 'ToolsPanel' );

	// Marks the render that follows a reset so items can tell a reset apart
	// from the user switching them off. Clearing it from an effect rather than
	// as each control updates keeps the whole reset within one pass; otherwise
	// later controls see it already cleared and reset themselves again from
	// stale data.
	const [ isResetting, setIsResetting ] = useState( false );

	useEffect( () => {
		if ( isResetting ) {
			setIsResetting( false );
		}
	}, [ isResetting ] );

	const [ { panelItems, menuItemOrder, menuItemValues }, panelDispatch ] =
		useReducer( panelReducer, undefined, emptyState );

	// Reset all filters registered against the context directly, by consumers
	// that aren't themselves a panel item. Items supply theirs when they
	// register.
	const [ externalResetAllFilters, dispatchResetAllFilters ] = useReducer(
		resetAllFiltersReducer,
		[]
	);

	const registerPanelItem = useCallback(
		( item: RegisteredToolsPanelItem ) => {
			panelDispatch( { type: 'REGISTER_PANEL', item } );
		},
		[]
	);

	const deregisterPanelItem = useCallback(
		( label: string, item?: RegisteredToolsPanelItem ) => {
			panelDispatch( { type: 'UNREGISTER_PANEL', label, item } );
		},
		[]
	);

	const registerResetAllFilter = useCallback( ( filter: ResetAllFilter ) => {
		dispatchResetAllFilters( { type: 'REGISTER', filter } );
	}, [] );

	const deregisterResetAllFilter = useCallback(
		( filter: ResetAllFilter ) => {
			dispatchResetAllFilters( { type: 'UNREGISTER', filter } );
		},
		[]
	);

	// Argument order is unchanged from before this hook derived the menu; only
	// the group argument is gone, since it follows from `isShownByDefault`.
	const flagItemCustomization = useCallback(
		( value: boolean, label: string ) => {
			panelDispatch( { type: 'UPDATE_VALUE', label, value } );
		},
		[]
	);

	// Derived during render so the panel can never paint a half-built menu.
	// See: https://github.com/WordPress/gutenberg/pull/65564
	const menuItems = useMemo( () => {
		const result: ToolsPanelMenuItems = { default: {}, optional: {} };
		const byLabel = new Map(
			panelItems.map( ( item ) => [ item.label, item ] )
		);

		const add = ( item: RegisteredToolsPanelItem ) => {
			result[ getMenuGroup( item ) ][ item.label ] =
				menuItemValues[ item.label ] ?? item.hasValue();
		};

		menuItemOrder.forEach( ( label ) => {
			const item = byLabel.get( label );
			if ( item ) {
				add( item );
				byLabel.delete( label );
			}
		} );
		byLabel.forEach( add );

		return result;
	}, [ panelItems, menuItemOrder, menuItemValues ] );

	// Drives the plus icon and the empty panel styling.
	const areAllOptionalControlsHidden = useMemo( () => {
		return (
			isMenuItemTypeEmpty( menuItems.default ) &&
			! isMenuItemTypeEmpty( menuItems.optional ) &&
			Object.values( menuItems.optional ).every(
				( isSelected ) => ! isSelected
			)
		);
	}, [ menuItems ] );

	const classes = clsx(
		styles[ 'tools-panel' ],
		hasInnerWrapper && styles[ 'tools-panel-with-inner-wrapper' ],
		areAllOptionalControlsHidden &&
			styles[ 'tools-panel-hidden-inner-wrapper' ],
		className
	);

	const toggleItem = useCallback( ( label: string ) => {
		panelDispatch( { type: 'TOGGLE_VALUE', label } );
	}, [] );

	const resetAllFilters = useMemo( () => {
		const itemFilters = panelItems
			.map( ( item ) => item.resetAllFilter )
			.filter( ( filter ): filter is ResetAllFilter => !! filter );

		return [ ...itemFilters, ...externalResetAllFilters ];
	}, [ panelItems, externalResetAllFilters ] );

	const resetAllItems = useCallback( () => {
		if ( typeof resetAll === 'function' ) {
			setIsResetting( true );
			resetAll( resetAllFilters );
		}

		panelDispatch( { type: 'RESET_ALL' } );
	}, [ resetAllFilters, resetAll ] );

	// Lets `ItemGroup` style the visible ends of the panel when hidden
	// placeholder items sit among the children.
	const getFirstVisibleItemLabel = ( items: RegisteredToolsPanelItem[] ) => {
		const optionalItems = menuItems.optional || {};
		const firstItem = items.find(
			( item ) => item.isShownByDefault || optionalItems[ item.label ]
		);

		return firstItem?.label;
	};

	const firstDisplayedItem = getFirstVisibleItemLabel( panelItems );
	const lastDisplayedItem = getFirstVisibleItemLabel(
		[ ...panelItems ].reverse()
	);

	const hasMenuItems = panelItems.length > 0;

	const panelContext = useMemo(
		() => ( {
			areAllOptionalControlsHidden,
			deregisterPanelItem,
			deregisterResetAllFilter,
			firstDisplayedItem,
			flagItemCustomization,
			hasMenuItems,
			isResetting,
			lastDisplayedItem,
			menuItems,
			panelId,
			registerPanelItem,
			registerResetAllFilter,
			shouldRenderPlaceholderItems,
			__experimentalFirstVisibleItemClass,
			__experimentalLastVisibleItemClass,
		} ),
		[
			areAllOptionalControlsHidden,
			deregisterPanelItem,
			deregisterResetAllFilter,
			firstDisplayedItem,
			flagItemCustomization,
			isResetting,
			lastDisplayedItem,
			menuItems,
			panelId,
			hasMenuItems,
			registerResetAllFilter,
			registerPanelItem,
			shouldRenderPlaceholderItems,
			__experimentalFirstVisibleItemClass,
			__experimentalLastVisibleItemClass,
		]
	);

	return {
		...otherProps,
		headingLevel,
		panelContext,
		resetAllItems,
		toggleItem,
		className: classes,
	};
}
