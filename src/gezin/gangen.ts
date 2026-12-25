/** In welke gang van de winkel iets ligt. Kennen we het woord niet, dan "overig"; wat het gezin zelf kiest gaat altijd voor. */
export const GANGEN = ["groente", "brood", "vlees", "zuivel", "beleg", "voorraad", "kruiden", "snoep", "drinken", "diepvries", "verzorging", "huishouden", "dier", "overig"] as const;
export type Gang = (typeof GANGEN)[number];

const WOORDEN: Record<Exclude<Gang, "overig">, string> = {
  diepvries: "diepvries,ijsjes,frites,friet,patat,vissticks,roomijs,frozen",
  groente: "appel,appels,appeltjes,peer,peren,banaan,bananen,sinaasappel,sinaasappels,mandarijn,mandarijnen,citroen,citroenen,limoen,druiven,aardbei,aardbeien,bosbessen,framboos,frambozen,kiwi,mango,ananas,meloen,avocado,tomaat,tomaten,cherrytomaatjes,komkommer,paprika,sla,ijsbergsla,rucola,spinazie,andijvie,wortel,wortels,wortelen,ui,uien,bosui,sjalot,knoflook,prei,courgette,aubergine,broccoli,bloemkool,spruitjes,boerenkool,witlof,venkel,champignon,champignons,aardappel,aardappels,aardappelen,krieltjes,sperziebonen,peultjes,radijs,radijsjes,biet,bietjes,pompoen,gember,basilicum,peterselie,koriander,munt,bieslook,selderij,fruit,groente,soepgroente,apple,apples,pear,bananas,banana,tomatoes,tomato,onions,onion,garlic,carrots,potatoes,potato,lettuce,cucumber,mushrooms",
  brood: "brood,bruinbrood,witbrood,volkoren,stokbrood,croissant,croissants,bolletjes,broodjes,pistolets,krentenbollen,beschuit,crackers,knackebrod,wraps,wrap,pita,toast,afbakbroodjes,ontbijtkoek,bread,rolls",
  vlees: "gehakt,kip,kipfilet,kippendijen,kippenpoten,drumsticks,biefstuk,rundvlees,varkensvlees,speklapjes,spek,spekjes,worst,rookworst,braadworst,hamburger,hamburgers,slavinken,schnitzel,schnitzels,karbonade,zalm,kabeljauw,vis,tonijnsteak,garnalen,haring,makreel,tofu,tempeh,vegaburger,vleesvervanger,chicken,beef,mince,salmon,fish,shrimp",
  zuivel: "melk,halfvolle,karnemelk,yoghurt,kwark,vla,ei,eieren,boter,roomboter,margarine,kaas,feta,mozzarella,parmezaan,geitenkaas,brie,smeerkaas,slagroom,kookroom,room,creme,fraiche,zure,havermelk,sojamelk,amandelmelk,drinkyoghurt,milk,eggs,butter,cheese,yogurt,cream",
  beleg: "pindakaas,jam,hagelslag,vlokken,stroop,honing,chocopasta,nutella,ham,salami,filet,americain,kipfilet-beleg,leverworst,pate,hummus,muesli,cornflakes,havermout,cruesli,granola,ontbijtgranen,vleeswaren,jam,peanut",
  voorraad: "pasta,spaghetti,macaroni,penne,lasagne,lasagnebladen,noedels,mie,rijst,couscous,bulgur,quinoa,linzen,kikkererwten,bonen,bruine,kidneybonen,tomatenblokjes,tomatenpuree,passata,tomatensaus,pastasaus,soep,bouillon,bouillonblokjes,kokosmelk,olijfolie,olie,zonnebloemolie,azijn,bloem,zelfrijzend,bakmeel,gist,suiker,basterdsuiker,poedersuiker,vanillesuiker,bakpoeder,maizena,tonijn,mais,augurken,olijven,rice,flour,sugar,oil,beans",
  kruiden: "zout,peper,paprikapoeder,kerrie,kaneel,oregano,tijm,rozemarijn,nootmuskaat,komijn,kurkuma,chilipoeder,laurier,ketchup,mayonaise,mosterd,sambal,ketjap,sojasaus,currysaus,knoflooksaus,dressing,pesto,salt,pepper,mustard",
  snoep: "chips,nootjes,noten,pinda,cashewnoten,koek,koekjes,stroopwafels,chocolade,reep,snoep,drop,popcorn,zoutjes,borrelnootjes,taart,cake,speculaas,pepernoten,biscuits,chocolate,cookies,crisps",
  drinken: "water,spa,bronwater,sap,sinaasappelsap,appelsap,cola,fris,frisdrank,sinas,ijsthee,limonade,siroop,ranja,bier,wijn,rode,witte,koffie,koffiebonen,koffiepads,koffiecups,thee,theezakjes,juice,beer,wine,coffee,tea",
  verzorging: "shampoo,conditioner,douchegel,zeep,handzeep,tandpasta,tandenborstel,tandenborstels,deodorant,scheermesjes,scheerschuim,wattenstaafjes,watten,maandverband,tampons,inlegkruisjes,zonnebrand,paracetamol,pleisters,luiers,luier,billendoekjes,babydoekjes,toothpaste,soap,diapers",
  huishouden: "wc-papier,toiletpapier,keukenpapier,keukenrol,wasmiddel,wasverzachter,afwasmiddel,vaatwastabletten,vaatwasblokjes,allesreiniger,schoonmaakmiddel,bleek,sponsjes,schuursponsjes,vuilniszakken,pedaalemmerzakken,aluminiumfolie,bakpapier,vershoudfolie,diepvrieszakjes,batterijen,lampen,kaarsen,servetten,zakdoekjes,tissues,detergent",
  dier: "kattenvoer,hondenvoer,kattenbak,kattenbakvulling,kattengrit,brokjes,brokken,hondensnoepjes,konijnenvoer,hooi,vogelvoer,visvoer",
};
const OPZOEK = new Map((Object.entries(WOORDEN) as [Gang, string][]).flatMap(([g, w]) => w.split(",").map((x) => [x, g] as const)));
export function gangVan(naam: string): Gang {
  const w = naam.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").split(/[^a-z-]+/).filter(Boolean);
  if (w.some((x) => OPZOEK.get(x) === "diepvries")) return "diepvries";
  // Het laatste bekende woord zegt meestal wat het is: "rode wijn", "blik tomatenblokjes".
  for (const x of [...w].reverse()) { const g = OPZOEK.get(x); if (g) return g; }
  for (const x of [...w].reverse()) for (let i = 1; i < x.length - 3; i++) { const g = OPZOEK.get(x.slice(i)); if (g) return g; } // "volkorenspaghetti"
  return "overig";
}
