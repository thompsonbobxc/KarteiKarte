// Inputs shared by the unit tests and the Swift parity test (the same cases as Tools/CoreTest/main.swift, plus more).
'use strict';

const chapter1 = { name: 'A1 Chapter 1', hidden: false, rows: [
  ['German', 'English', 'Type', 'Plural / Forms', 'Example', 'Notes'],
  ['der Notfall', 'emergency', 'Noun', 'die Notfälle', '', ''],
  ['die Frage', 'question', 'Noun', 'die Fragen', 'Ich habe eine Frage.', ''],
  ['sprechen', 'to speak', 'Verb', 'spricht · sprach · hat gesprochen', 'Sprichst du Deutsch?', ''],
  ['  schön ', 'beautiful', 'Adj', '', '', 'also: nice'],
  ['', 'no German', 'Noun', '', '', ''],
  ['die Leute', 'people', 'Noun', 'plural only', '', ''],
  ['der/die Deutsche', 'German person', 'n', '', '', ''],
]};
const chapter2 = { name: ' B1 Chapter 31 ', hidden: false, rows: [
  ['german', 'English translation', 'Word type', 'Forms', 'Beispiel', 'Note', 'Bedeutung'],
  ['die Frage', 'question (again)', 'Noun', '', 'Das ist die Frage.', '', 'etwas, das man wissen will'],
  ['die  Umwelt', 'environment', 'Noun', 'no plural', '', '', ''],
  ['schützen', 'to protect', '', '', '', '', ''],
  ['zum Beispiel', 'for example', 'Expression', '', '', '', ''],
  ['oft', 'often', 'adverb', '', '', '', ''],
]};
const nvv = { name: 'Nomen-Verb-Verbindungen', hidden: false, rows: [
  ['German', 'Bedeutung', 'English', 'Type', 'Example', 'Notes'],
  ['Angst haben vor (+ Dat.)', 'sich ängstigen vor', 'to be afraid of', 'Nomen-Verb', 'Ich habe Angst davor, zu spät zu kommen.', ''],
  ['in Frage kommen', 'möglich sein', 'to be possible', 'NVV', '', ''],
]};
const hidden = { name: '_orig Sheet1', hidden: false, rows: [['German', 'English'], ['alt', 'old']] };
const hidden2 = { name: 'Old stuff', hidden: true, rows: [['German', 'English'], ['alt', 'old']] };
const start = { name: 'Start Here', hidden: false, rows: [['German', 'English'], ['x', 'y']] };
const template = { name: 'New Chapter Template', hidden: false, rows: [['German', 'English'], ['x', 'y']] };
const notVocab = { name: 'Notes', hidden: false, rows: [['Something', 'Else'], ['a', 'b']] };
const wortbar = { name: 'Words I had to look up', hidden: false, rows: [
  ['First looked up', 'Search', 'From', 'Translation', 'To', 'German', 'Article', 'Word type', 'Grammar', 'Times looked up'],
  ['13/12/2026', 'gondola', 'English', 'Gondel', 'German', 'Gondel', 'die', 'noun', 'die Gondel (pl. die Gondeln)', '2'],
  ['13/12/2026', 'notfall', 'German', 'emergency', 'English', 'notfall', 'der', 'noun', 'der Notfall (pl. die Notfälle)', '1'],
  ['15/12/2026', 'to run', 'English', 'laufen', 'German', 'laufen', '', 'verb', 'laufen: lief, ist gelaufen', '2'],
  ['16/12/2026', 'the regular routine', 'English', 'Die gewohnte Routine', 'German', 'Die gewohnte Routine', '', 'adjective, noun', 'gewohnt; die Routine', '1'],
  ['16/12/2026', 'verfolgt', 'German', 'pursued', 'English', 'verfolgt', '', 'verb', 'verfolgen: verfolgte, hat verfolgt – Präsens or Imperativ (verfolgt)', '1'],
  ['17/12/2026', 'to hand over', 'English', 'übergeben', 'German', 'übergeben', '', 'verb', 'übergeben: übergab, hat übergeben', '1'],
  ['17/12/2026', 'sammeln', 'German', 'to collect', 'English', '', '', 'verb', 'sammeln: sammelte, hat gesammelt', '1'],
  ['26/12/2026', 'zusammenhalten', 'German', 'to stick together', 'English', '', '', 'verb', 'zusammenhalten: hielt zusammen, hat zusammengehalten', '1'],
  ['26/12/2026', 'to arrive', 'English', 'ankommen', 'German', 'ankommen', '', 'verb', 'ankommen: kam an, ist angekommen', '1'],
  ['17/12/2026', 'das Glück haben', 'German', 'to be lucky', 'English', '', '', 'noun', '', '1'],
]};

const sheets = [start, hidden, hidden2, chapter1, chapter2, nvv, template, notVocab];
const extra = [{ sheet: wortbar, spreadsheetID: 'WORTBAR' }];

const verbRows = [
  ['sprechen', 'spricht · sprach · hat gesprochen'],
  ['abhängen von (+ Dat.)', 'hängt ab · hing ab · hat abgehangen'],
  ['sich auseinandersetzen mit (+ Dat.)', 'setzt sich auseinander · setzte sich auseinander · hat sich auseinandergesetzt'],
  ['spazieren gehen', 'geht spazieren · ging spazieren · ist spazieren gegangen'],
  ['sein', 'ist · war · ist gewesen'], ['können', 'kann · konnte · hat gekonnt'], ['arbeiten', 'arbeitet · arbeitete · hat gearbeitet'],
  ['halten', 'hält · hielt · hat gehalten'], ['lesen', 'liest · las · hat gelesen'], ['fahren', 'fährt · fuhr · ist gefahren'],
  ['öffnen', 'öffnet · öffnete · hat geöffnet'], ['sich ändern', 'ändert sich · änderte sich · hat sich geändert'],
  ['wissen', 'weiß · wusste · hat gewusst'], ['denken', 'denkt · dachte · hat gedacht'], ['sammeln', 'sammelt · sammelte · hat gesammelt'],
  ['tanzen', 'tanzt · tanzte · hat getanzt'], ['wehtun', 'tut weh · tat weh · hat wehgetan'], ['jdm. etw. vorwerfen', 'wirft vor · warf vor · hat vorgeworfen'],
  ['verbrennen', 'verbrennt · verbrannte · hat verbrannt'], ['rennen', 'rennt · rannte · ist gerannt'], ['atmen', 'atmet · atmete · hat geatmet'],
  ['Rad fahren', 'fährt Rad · fuhr Rad · ist Rad gefahren'], ['sich freuen auf / über (+ Akk.)', 'freut sich · freute sich · hat sich gefreut'],
  ['ändern', 'ändert · änderte · hat geändert'], ['tun', 'tut · tat · hat getan'], ['haben', 'hat · hatte · hat gehabt'],
  ['werden', 'wird · wurde · ist geworden'], ['mögen', 'mag · mochte · hat gemocht'], ['wandern', 'wandert · wanderte · ist gewandert'],
  ['küssen', 'küsst · küsste · hat geküsst'], ['heißen', 'heißt · hieß · hat geheißen'], ['senden', 'sendet · sandte · hat gesandt'],
  ['nehmen', 'nimmt · nahm · hat genommen'], ['laufen', 'läuft · lief · ist gelaufen'], ['kaputt', 'x · y · z'], ['gehen', 'geht · ging'],
  ['schwimmen …', 'schwimmt · schwamm · ist geschwommen'], ['es gibt', 'gibt · gab · hat gegeben'], ['rechnen', 'rechnet · rechnete · hat gerechnet'],
  ['zusammenhalten', 'zusammenhaltet · hielt zusammen · hat zusammengehalten'], ['sich überlegen', 'überlegt sich · überlegte sich · hat sich überlegt'],
  ['umgehen mit (+ Dat.)', 'geht um · ging um · ist umgegangen'], ['schwerfallen', 'fällt schwer · fiel schwer · ist schwergefallen'],
  ['aufhören', 'hört · hörte auf · hat aufgehört'], ['Ski fahren', 'fährt Ski · fuhr Ski · ist Ski gefahren'], ['anfangen', 'fängt an · fing an · hat angefangen'], ['bekommen', 'bekommt · bekam · hat bekommen'],
].map(([german, forms]) => ({ id: german.toLowerCase().split(/\s+/).filter(Boolean).join(' '), german, english: 'x', type: 'Verb', forms, example: '', notes: '', chapters: ['c'] }));

const wikitext = [
  `== sprechen ({{Sprache|Deutsch}}) ==
=== {{Wortart|Verb|Deutsch}} ===
{{Deutsch Verb Übersicht
|Präsens_ich=spreche
|Präsens_du=sprichst
|Präsens_er, sie, es=spricht
|Präteritum_ich=sprach
|Partizip II=gesprochen
|Konjunktiv II_ich=spräche
|Imperativ Singular=sprich!
|Imperativ Plural=sprecht!
|Hilfsverb=haben
}}
{{Bedeutungen}}
== sprechen ({{Sprache|Englisch}}) ==
{{Deutsch Verb Übersicht
|Präsens_ich=WRONG
}}`,
  `== abhängen ({{Sprache|Deutsch}}) ==
{{Deutsch Verb Übersicht
|Präsens_ich=hänge ab
|Präsens_du=hängst ab
|Präsens_er, sie, es=hängt ab
|Präteritum_ich=hing ab, hängte ab
|Partizip II=abgehangen<ref>x</ref>
|Konjunktiv II_ich=hinge ab
|Imperativ Singular=häng ab!, hänge ab!
|Bemerkung=[[Wort|Anzeige]] und {{Ü|en|x}}
}}`,
  `== Haus ({{Sprache|Deutsch}}) ==
{{Deutsch Substantiv Übersicht
|Genus=n
}}`,
  `== sich ändern ({{Sprache|Deutsch}}) ==
{{Deutsch Verb Übersicht
|Präsens_ich=ändere mich
|Präsens_du=änderst dich
|Präsens_er, sie, es=ändert sich
|Präteritum_ich=änderte mich
|Partizip II=geändert
|Konjunktiv II_ich=—
|Imperativ Singular=ändere dich!
|Imperativ Singular=ändre dich!
}}`,
];

module.exports = { sheets, extra, verbRows, wikitext, wortbar, chapter1 };
