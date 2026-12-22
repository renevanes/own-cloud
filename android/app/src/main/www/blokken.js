// Korte schermen: elk blok (.block) met een kopje wordt een uitklapblok; er staat er steeds hooguit één open.
window.kort = function (root, open) {
  "use strict";
  var all = [];
  Array.prototype.forEach.call(root.querySelectorAll(":scope > .block"), function (b) {
    var h = b.querySelector("h2, h3");
    if (!h) return;
    var d = document.createElement("details"), s = document.createElement("summary");
    d.className = b.className + " fold";
    if (b.id) d.id = b.id;
    // De inhoud van het kopje verhuist mee: wat een script daarin bijwerkt (zoals het versienummer) blijft werken.
    while (h.firstChild) s.appendChild(h.firstChild);
    h.remove();
    d.appendChild(s);
    while (b.firstChild) d.appendChild(b.firstChild);
    b.replaceWith(d);
    all.push(d);
  });
  all.forEach(function (d, i) {
    d.open = i === open;
    d.addEventListener("toggle", function () { if (d.open) all.forEach(function (o) { if (o !== d) o.open = false; }); });
  });
};
