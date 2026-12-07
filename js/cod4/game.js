/*
 * CoD4 and its tabs (the format is described in js/shared/games.js). Links
 * from before the games existed (#killfeed-colors) lead to these tabs.
 */
window.GAMES.push({
	id: "cod4",
	name: "CoD4",
	title: "CoD4 Tools",
	icon: "assets/cod4/icons/cod4.png",
	favicon: "assets/cod4/icons/cod4.png",
	legacyLinks: true,
	// the tab bar: alphabetical by label (case-insensitive), FAQ last; the first opens for #cod4
	tabs: [
		{ id: "tab-checker", panel: "panel-checker", label: "config checker", slug: "config-checker",
			scripts: ["js/cod4/configcheck.js"] },
		{ id: "tab-demos", panel: "panel-demos", label: "demo viewer", slug: "demos" },
		{ id: "tab-dvars", panel: "panel-dvars", label: "dvars", slug: "dvars",
			scripts: ["js/shared/dvar-table.js", "js/cod4/dvars-data.js", "js/cod4/dvars.js"] },
		{ id: "tab-ft", panel: "panel-ft", label: "filmtweaks", slug: "filmtweaks",
			scripts: ["css/filmtweaks.css", "js/shared/decimal.js", "js/cod4/dvars-subset.js", "js/cod4/filmtweaks-360.js",
				"js/cod4/filmtweaks.js"] },
		{ id: "tab-killfeed", panel: "panel-killfeed", label: "killfeed colors", slug: "killfeed-colors",
			scripts: ["js/shared/decimal.js", "js/cod4/killfeed-icons.js", "js/cod4/killfeed.js"] },
		{ id: "tab-mm", panel: "panel-mm", label: "minimap generator", slug: "minimap-generator",
			scripts: ["js/shared/decimal.js", "js/cod4/dvars-subset.js", "js/cod4/minimap/icons.js", "js/cod4/minimap/maps.js", "js/cod4/minimap.js"] },
		{ id: "tab-rcon", panel: "panel-rcon", label: "rcon commands", slug: "rcon-commands",
			scripts: ["js/cod4/rcon.js"] },
		{ id: "tab-sb", panel: "panel-sb", label: "scoreboard generator", slug: "scoreboard-generator",
			scripts: ["js/shared/decimal.js", "js/cod4/dvars-subset.js", "js/cod4/scoreboard.js"] },
		{ id: "tab-srv", panel: "panel-srv", label: "server configuration", slug: "server-configuration",
			scripts: ["js/cod4/serverconfig.js"] },
		{ id: "tab-faq", panel: "panel-faq", label: "FAQ", slug: "faq",
			scripts: ["js/cod4/faq.js"] }
	]
});
