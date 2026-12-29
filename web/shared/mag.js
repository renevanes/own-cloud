/** Wat de eigenaar van de cloud voor deze persoon uitzette (src/rechten): een app als "app-mail", of iets wat je kunt doen, zoals "koppelen". De cloud bewaakt het zelf; hier halen we alleen uit beeld wat toch niet kan. */
export const magNiet = (me, recht) => !!me?.magNiet?.includes(recht);
