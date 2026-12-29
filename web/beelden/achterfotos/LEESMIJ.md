# De foto's achter de app

Van elke foto staan er drie maten: `<naam>.webp` voor een breed scherm, `<naam>-tel.webp` voor een telefoon en `<naam>-klein.webp` voor het scherm waar je kiest.
De lijst met namen, kleuren en makers staat in `web/shared/achterfotos.js`. We hebben de foto's bijgesneden en verkleind, verder niets.

| Foto | Maker | Licentie | Waar hij vandaan komt |
| --- | --- | --- | --- |
| matterhorn | William Beckwith | CC BY-SA 4.0 | budgie-wallpapers (Ubuntu Budgie 20.04) |
| stenenmeer | sigisagi | CC BY-SA 4.0 | budgie-wallpapers (Ubuntu Budgie 22.04) |
| nevelberg | Matteo Botto | CC BY-SA 4.0 | ubuntu-mate-wallpapers-photos |
| avondrood | Tommy Lisbin | CC BY-SA 4.0 | ubuntu-mate-wallpapers-photos |
| quiraing | Andrew Ridley | CC BY-SA 4.0 | ubuntu-mate-wallpapers-photos |
| sterrennacht | Štefan Štefančík | CC BY-SA 4.0 | ubuntu-mate-wallpapers-photos |
| sherburne, duin | Budgie Desktop | CC0 | budgie-backgrounds |
| pastelzee | Didier Baertschiger | CC0 | budgie-wallpapers (Ubuntu Budgie 19.10) |
| zonnester | Eberhard Grossgasteiger | CC0 | budgie-wallpapers (Ubuntu Budgie 19.10) |
| aarde | NASA | CC BY-SA 4.0 | ubuntu-mate-wallpapers-photos |

De licenties staan zo in de bestanden `copyright` van die pakketten. CC BY-SA 4.0: https://creativecommons.org/licenses/by-sa/4.0/deed.nl. Bij die foto's horen de maker
en de licentie altijd in beeld te staan op het scherm waar je kiest (`features/achterfoto.js`); de bijgesneden foto's vallen onder dezelfde licentie.
De rest van Eigen Cloud valt daar niet onder.

Een foto vervangen: geef hem een nieuwe naam, want een toestel bewaart hem onder zijn naam. Een foto erbij: drie maten hier, een regel in `achterfotos.js` en een regel in deze tabel. `test/achterfoto.test.ts` kijkt of alles er is, en
`test/browser/achterfoto.spec.ts` of de letters erop te lezen zijn. Alleen foto's waarvan de licentie vaststaat, en zonder herkenbare mensen.
