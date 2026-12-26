/**
 * Ongedaan maken in een vel dat je bewerkt. De browser kan dat zelf alleen voor wat je typt; een tabel, een plaatje of een kop die wij
 * zetten kent hij niet. Daarom onthouden we hoe het vel eruitzag vóór elke stap; typen achter elkaar is één stap.
 */
export function maakStappen(vel) {
  const terug = [], vooruit = []; let soort = "", laatst = 0;
  const pad = (n) => { const p = []; for (; n && n !== vel; n = n.parentNode) p.unshift([...n.parentNode.childNodes].indexOf(n)); return p; };
  const beeld = () => { const s = getSelection(), plek = s.rangeCount && vel.contains(s.anchorNode) ? [pad(s.anchorNode), s.anchorOffset] : null; return { delen: [...vel.childNodes].map((n) => n.cloneNode(true)), plek }; };
  const zet = ({ delen, plek }) => {
    vel.replaceChildren(...delen); soort = ""; if (!plek) return;
    let n = vel; for (const i of plek[0]) n = n?.childNodes[i]; if (n) getSelection().collapse(n, Math.min(plek[1], n.nodeType === 3 ? n.length : n.childNodes.length));
  };
  return {
    /** Vlak vóór een wijziging. Met een soort telt wat er kort na elkaar komt als één stap. */
    onthoud(s = "") {
      const nu = Date.now(), zelfde = s && s === soort && nu - laatst < 1500; soort = s; laatst = nu; if (zelfde) return;
      vooruit.length = 0; terug.push(beeld()); const hooguit = Math.max(5, Math.min(100, Math.floor(200_000 / (vel.getElementsByTagName("*").length + 1)))); while (terug.length > hooguit) terug.shift();
    },
    /** De stap ging toch niet door. */
    vergeet() { terug.pop(); soort = ""; },
    terug() { if (!terug.length) return false; vooruit.push(beeld()); zet(terug.pop()); return true; },
    vooruit() { if (!vooruit.length) return false; terug.push(beeld()); zet(vooruit.pop()); return true; },
    get kan() { return terug.length > 0; },
  };
}
