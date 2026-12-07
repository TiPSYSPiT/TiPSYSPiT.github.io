/*
 * The site's version: js/shared/loader.js adds it to the address of every script
 * and style sheet it loads (?v=...), and index.html carries the same value on its
 * own tags, so a browser never mixes a new page with files it kept from the last
 * deploy. Change it here AND in index.html (search for "?v=") whenever the site
 * is deployed with changes. The pictures in assets/ are not versioned: they
 * are large and change rarely, so a new version does not fetch them again.
 */
window.SITE_VERSION = "2026-12-07";
