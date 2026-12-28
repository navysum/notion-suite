import type { Automation } from "./db/automation";
import type { ButtonConfig } from "./db/button";
/**
 * Core data model.
 *
 * A "database" is just a folder of notes. Every note inside it is a row, and
 * every YAML frontmatter key on that note is a property value. The schema below
 * is the only thing the plugin stores itself -- it describes how to interpret
 * and edit those frontmatter keys, which keeps the vault plain-text and portable.
 */

export type PropertyType =
	| "text"
	| "number"
	| "select"
	| "status"
	| "multiselect"
	| "date"
	| "checkbox"
	| "url"
	| "email"
	| "phone"
	| "person"
	| "files"
	| "relation"
	| "rollup"
	| "uniqueid"
	| "formula"
	| "created"
	| "updated"
	| "button";

export const PROPERTY_TYPES: PropertyType[] = [
	"text",
	"number",
	"select",
	"status",
	"multiselect",
	"date",
	"checkbox",
	"url",
	"email",
	"phone",
	"person",
	"files",
	"relation",
	"rollup",
	"uniqueid",
	"formula",
	"created",
	"updated",
	"button",
];

export const PROPERTY_TYPE_LABELS: Record<PropertyType, string> = {
	text: "Text",
	number: "Number",
	select: "Select",
	status: "Status",
	multiselect: "Multi-select",
	date: "Date",
	checkbox: "Checkbox",
	url: "URL",
	email: "Email",
	phone: "Phone",
	person: "Person",
	files: "Files & media",
	relation: "Relation",
	rollup: "Rollup",
	uniqueid: "Unique ID",
	formula: "Formula",
	created: "Created time",
	updated: "Last edited time",
	button: "Button",
};

/** Notion's select-option palette, mapped onto CSS custom properties. */
export type OptionColor =
	| "default"
	| "gray"
	| "brown"
	| "orange"
	| "yellow"
	| "green"
	| "blue"
	| "purple"
	| "pink"
	| "red";

export const OPTION_COLORS: OptionColor[] = [
	"default",
	"gray",
	"brown",
	"orange",
	"yellow",
	"green",
	"blue",
	"purple",
	"pink",
	"red",
];

export interface SelectOption {
	name: string;
	color: OptionColor;
}

/**
 * How a rollup collapses the values it gathered from related rows.
 * Mirrors the calculate menu Notion shows on a rollup property.
 */
export type RollupFunction =
	| "show_original"
	| "count_all"
	| "count_values"
	| "count_unique"
	| "count_empty"
	| "count_not_empty"
	| "percent_empty"
	| "percent_not_empty"
	| "sum"
	| "average"
	| "median"
	| "min"
	| "max"
	| "range"
	| "earliest"
	| "latest"
	| "date_range"
	| "checked"
	| "unchecked"
	| "percent_checked"
	| "percent_unchecked";

export const ROLLUP_FUNCTIONS: RollupFunction[] = [
	"show_original",
	"count_all",
	"count_values",
	"count_unique",
	"count_empty",
	"count_not_empty",
	"percent_empty",
	"percent_not_empty",
	"sum",
	"average",
	"median",
	"min",
	"max",
	"range",
	"earliest",
	"latest",
	"date_range",
	"checked",
	"unchecked",
	"percent_checked",
	"percent_unchecked",
];

export const ROLLUP_FUNCTION_LABELS: Record<RollupFunction, string> = {
	show_original: "Show original",
	count_all: "Count all",
	count_values: "Count values",
	count_unique: "Count unique values",
	count_empty: "Count empty",
	count_not_empty: "Count not empty",
	percent_empty: "Percent empty",
	percent_not_empty: "Percent not empty",
	sum: "Sum",
	average: "Average",
	median: "Median",
	min: "Min",
	max: "Max",
	range: "Range",
	earliest: "Earliest date",
	latest: "Latest date",
	date_range: "Date range (days)",
	checked: "Checked",
	unchecked: "Unchecked",
	percent_checked: "Percent checked",
	percent_unchecked: "Percent unchecked",
};

/** The property id a rollup uses to mean "the related note's title". */
export const ROLLUP_TITLE_KEY = "__name__";

export interface PropertyDef {
	/** The frontmatter key this property reads and writes. */
	id: string;
	name: string;
	type: PropertyType;
	options?: SelectOption[];
	/** For `relation`: the id of the database being pointed at. */
	relationDatabaseId?: string;
	/**
	 * For `relation`: the property on the *other* database that mirrors this
	 * one, making the relation two-way. Absent leaves it one-way, which is what
	 * every relation was before this existed.
	 */
	reverseProperty?: string;
	/** For `rollup`: the relation property *on this database* to follow. */
	rollupRelation?: string;
	/** For `rollup`: the property in the related database to gather, or
	 *  `ROLLUP_TITLE_KEY` to gather the related notes' titles. */
	rollupProperty?: string;
	/** For `rollup`: how the gathered values are collapsed into one. */
	rollupFunction?: RollupFunction;
	/** For `status`: which stage each option belongs to. */
	statusStages?: Record<string, StatusStage>;
	/** For `uniqueid`: the prefix put in front of the number, e.g. "TASK". */
	idPrefix?: string;
	/** For `formula`: an expression evaluated per row. */
	formula?: string;
	/** For `date`: the reminder every row gets, e.g. "1 day before". */
	reminder?: string;
	/** For `button`: what it says and what it does. It holds no value. */
	button?: ButtonConfig;
	numberFormat?: "plain" | "percent" | "currency";
	/**
	 * ISO code for a currency-formatted number, e.g. `GBP`. Absent means the
	 * machine's own locale decides, which is right far more often than the
	 * dollar sign this used to hard-code.
	 */
	currency?: string;
	hidden?: boolean;
	width?: number;
}

export type FilterOperator =
	| "is"
	| "is_not"
	| "contains"
	| "not_contains"
	| "starts_with"
	| "ends_with"
	| "is_empty"
	| "is_not_empty"
	| "gt"
	| "gte"
	| "lt"
	| "lte"
	| "before"
	| "after"
	| "on_or_before"
	| "on_or_after";

export interface FilterRule {
	property: string;
	operator: FilterOperator;
	value?: string | number | boolean;
}

/**
 * A filter is a tree, not a flat list: Notion allows
 * `Team is Eng AND (Priority is High OR Priority is Urgent)`.
 * A group's children are rules or further groups, nested a few levels deep.
 */
export interface FilterGroup {
	conjunction: "and" | "or";
	rules: FilterNode[];
}

export type FilterNode = FilterRule | FilterGroup;

/** Narrow a node without reaching for a cast at every call site. */
export function isFilterGroup(node: FilterNode): node is FilterGroup {
	return "conjunction" in node;
}

/** How deep a filter tree may nest before parsing gives up. */
export const MAX_FILTER_DEPTH = 3;

export interface SortRule {
	property: string;
	direction: "asc" | "desc";
}

export const VIEW_TYPES = [
	"table",
	"board",
	"gallery",
	"list",
	"calendar",
	"timeline",
	"feed",
	"map",
	"dashboard",
	"form",
] as const;

export type ViewType = (typeof VIEW_TYPES)[number];

/** One thing a form asks. `property` is a property id, or `name` for the title. */
export interface FormQuestion {
	property: string;
	/** The question as put to the reader. Defaults to the property's name. */
	label?: string;
	help?: string;
	required?: boolean;
}

/**
 * The three stages a status property's options are bucketed into.
 * Boards order their columns by this, and "is not done" filters read it.
 */
export type StatusStage = "todo" | "doing" | "done";

export const STATUS_STAGES: StatusStage[] = ["todo", "doing", "done"];

export const STATUS_STAGE_LABELS: Record<StatusStage, string> = {
	todo: "To do",
	doing: "In progress",
	done: "Complete",
};

export const PANEL_WIDTHS = ["third", "half", "wide", "full"] as const;

export type PanelWidth = (typeof PANEL_WIDTHS)[number];

/** One cell of a dashboard. It shows exactly one of the four. */
export interface DashboardPanel {
	/** Half when unset. */
	width?: PanelWidth;
	/**
	 * The name of another database, for a `view` or `type` panel to show instead of
	 * the dashboard's own. A chart or a widget names its own database in its keys.
	 */
	database?: string;
	/** A saved view of the dashboard's database, by name. */
	view?: string;
	/** A plain view of the dashboard's database. */
	type?: ViewType;
	/** The keys of a `notion-chart` block. */
	chart?: Record<string, unknown>;
	/** The keys of a `notion-widget` block. */
	widget?: Record<string, unknown>;
}

export interface ViewConfig {
	id: string;
	name: string;
	type: ViewType;
	databaseId: string;
	filter?: FilterGroup;
	sorts?: SortRule[];
	/** Board grouping / calendar date field. */
	groupBy?: string;
	dateProperty?: string;
	/** Property ids to show, in order. Empty means "all visible properties". */
	visibleProperties?: string[];
	coverProperty?: string;
	/** Map view: the property holding each row's coordinates. */
	locationProperty?: string;
	cardSize?: "small" | "medium" | "large";
	pageSize?: number;
	/** Column footer calculations, keyed by property id. */
	calculate?: Record<string, RollupFunction>;
	/** Timeline view: the properties bounding each bar. */
	timelineStart?: string;
	timelineEnd?: string;
	/** Timeline view: how much time one column covers. */
	timelineScale?: "day" | "week" | "month";
	/** Timeline view: the relation property naming what each row is blocked by. */
	blockedBy?: string;
	/** Timeline view: moving a blocker later moves the rows it blocks. */
	shiftDependents?: boolean;
	/** Dashboard view: what it lays out, in order. */
	panels?: DashboardPanel[];
	/** Properties hidden in this view only, leaving other views untouched. */
	hiddenProperties?: string[];
	/** Board: a second grouping, splitting each column. */
	subGroupBy?: string;
	/** Board: columns the user has collapsed. */
	collapsedGroups?: string[];
	/** Board: per-column card limits. A column over its limit reads as over. */
	limits?: Record<string, number>;
	/**
	 * Board: what a limit means when a drop would exceed it.
	 * `soft` colours the count and lets the drop through; `ask` confirms first;
	 * `strict` refuses. Defaults to `soft`.
	 */
	limitMode?: "soft" | "ask" | "strict";
	/** Board: bucket a date grouping into overdue/today/this week/later. */
	dateBuckets?: boolean;
	/** Table: true wraps long cells, false cuts them off. Unset leaves them be. */
	wrap?: boolean;
	/** Table: keep the name column in place when scrolling sideways. */
	freeze?: boolean;
	/** Conditional colouring, in order of precedence. */
	colorRules?: ColorRule[];
	/** Form: the heading of a page's own form, which has no name to use. */
	title?: string;
	/** Form: the text under the title. */
	description?: string;
	/** Form: what to ask, in order. Absent asks for everything that can be answered. */
	questions?: FormQuestion[];
}

export interface ColorRule {
	color: OptionColor;
	filter: FilterGroup;
	/** Property id or name whose cell is coloured. Unset colours the whole row. */
	property?: string;
}

/**
 * Where a row sits in a manually ordered view.
 *
 * Manual order has to live somewhere durable, and the only durable place on a
 * folder-of-notes model is the note itself, so it is an ordinary number
 * property the user can see and edit.
 */
export const ORDER_STEP = 100;

/**
 * A pre-filled row.
 *
 * Storage-wise a template is exactly what a row is -- frontmatter plus a body --
 * so creating from one is a copy rather than a conversion.
 */
export interface RowTemplate {
	id: string;
	name: string;
	icon?: string;
	/** Property values applied to the new row. */
	values: Record<string, unknown>;
	/** Markdown placed in the new note's body. */
	body?: string;
}

export interface DatabaseSchema {
	id: string;
	name: string;
	/** Vault-relative folder holding one note per row. */
	folder: string;
	icon?: string;
	description?: string;
	properties: PropertyDef[];
	/** Width of the name column, which has no PropertyDef to carry one. */
	nameWidth?: number;
	views: ViewConfig[];
	/** Frontmatter applied to every newly created row. */
	defaultTemplate?: Record<string, unknown>;
	/** Named pre-filled rows, offered from the "New" button. */
	rowTemplates?: RowTemplate[];
	/** The row template every "New" starts from, by id. */
	defaultRowTemplate?: string;
	/** Property holding each row's parent, which turns rows into a tree. */
	/** Rules that write one property when another changes. */
	automations?: Automation[];
	/**
	 * Repeating rows: which property holds the rule, which date advances, and
	 * which checkbox ticking off creates the next one.
	 */
	recurrence?: {
		rule: string;
		date: string;
		trigger: string;
	};
	parentProperty?: string;
	/** Number property holding manual ordering. */
	orderProperty?: string;
	/** Next number a `uniqueid` property will hand out. */
	nextId?: number;
	createdAt: number;
}

/** A single row: the note plus its decoded property values. */
export interface DatabaseRow {
	path: string;
	name: string;
	values: Record<string, unknown>;
	ctime: number;
	mtime: number;
	/**
	 * The note's own `icon:` emoji, if it sets one.
	 *
	 * Notion shows a page's icon everywhere that page appears -- on the card,
	 * in the table, in the sidebar -- and a board of identical grey cards is
	 * much harder to scan than one you can recognise at a glance.
	 */
	icon?: string;
	/** How deep this row sits under its parents, when sub-items are in use. */
	depth?: number;
	/** Whether any row names this one as its parent. */
	hasChildren?: boolean;
}

export type ChartKind = "bar" | "column" | "line" | "area" | "pie" | "donut" | "scatter";

export type Aggregation =
	| "count"
	| "sum"
	| "average"
	| "median"
	| "min"
	| "max"
	| "count_unique"
	| "percent_checked";

export interface ChartConfig {
	database: string;
	kind: ChartKind;
	/** Property whose values become the categories / x-axis. */
	groupBy: string;
	/** Property being aggregated. Omitted for `count`. */
	value?: string;
	aggregation: Aggregation;
	/** Optional second grouping, producing one series per value. */
	series?: string;
	filter?: FilterGroup;
	sort?: "label" | "value" | "value_desc" | "none";
	limit?: number;
	title?: string;
	height?: number;
	stacked?: boolean;
	showLegend?: boolean;
	showValues?: boolean;
}
