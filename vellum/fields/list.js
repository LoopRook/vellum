// Provenance: own
// The one list of shipped looks, in order. The first is the default. Each name is a file in this folder
// (fields/<name>.js) that registers a look of the same name. Nothing in a page needs this file: the
// validator, the tools and the export read it. A new look that ships is one new file and one new line here.
// A look you add to your own copy goes in fields/extra/ and needs no line.
window.VELLUM_FIELDS = [
  'drift', // the default
  'flow',
];
