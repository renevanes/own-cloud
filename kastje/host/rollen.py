"""
Wat een kastje voor een bestaande cloud kan doen. Een vaste lijst: de cloud kiest er een uit, en kan nooit een opdracht of een programma sturen.

Een rol erbij: hier een regel, in src/kastjes/rollen.ts dezelfde naam, en in `machine()` (basis.py) wat hij van de computer vraagt. Een rol is een draad met
`stop()`, `nu_meteen()` en `stand()`; de rest (aanmelden, vragen wat er moet gebeuren, vertellen hoe het gaat) is voor elke rol hetzelfde.
"""
from kopie import Kopieer

ROLLEN = {"kopie": Kopieer}
