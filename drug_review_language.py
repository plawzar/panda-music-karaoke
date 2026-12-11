"""Spanish, French and German lyric vocabulary with local disambiguation."""

import re


def _words(expression):
    return re.compile(r"(?<!\w)(?:" + expression + r")(?!\w)", re.IGNORECASE)


# Spellings from PNSD, EUDA and AEMPS. A few unaccented forms are common in lyrics.
# https://pnsd.sanidad.gob.es/ciudadanos/informacion/
# https://www.euda.europa.eu/publications/drug-profiles_fr
# https://cima.aemps.es/cima/dochtml/ft/82719/FT_82719.html
_SUBSTANCES = _words(
    r"coca(?:í|i\u0301?)nas?|coca(?:ï|i\u0308?)ne|mari[gh]uanas?|hach(?:í|i\u0301?)s|"
    r"(?:met)?anfetaminas?|mefedrona|metadona|buprenorfina|fentanilo|ketamina|oxicodona|"
    r"(?:m[ée]th)?amph[ée]tamines?|m[ée]ph[ée]drone|m[ée]thadone|bupr[ée]norphine|k[ée]tamine|"
    r"kokain|hasch(?:isch|ich)|(?:meth)?amphetamin|mephedron|oxycodon"
)

_SPANISH_SMOKE = _words(r"fum(?:o|as|a|amos|áis|an|é|aste|ó|aron|aba|aban|ar|ando)")
_SPANISH_COCAINE = _words(r"(?:es)?nif(?:o|a|an|é|ó|ar|ando)|aspir(?:o|a|an|é|ó|ar)|una raya")
_SPANISH_HEROIN = _words(
    r"(?:es)?nif(?:o|a|an|é|ó|ar|ando)|inyect(?:o|a|an|é|ó|ar|ando)|sobredosis|consumo de"
)
_SPANISH_LITERAL = _words(r"jard[ií]n|c[ée]sped|porro de verduras|con patatas|con papas|sopa|receta de cocina")

_FRENCH_SMOKE = _words(r"fum(?:e|es|ent|er|é|ée|ait|ais|ons|ez)")
_FRENCH_COCAINE = _words(r"sniff(?:e|es|ent|er|é|ée|ait|ais)|une ligne de")
_FRENCH_HEROIN = _words(
    r"sniff(?:e|es|ent|er|é|ée|ait|ais)|inject(?:e|es|ent|er|é|ée|ait|ais)|piqu(?:e|es|ent|er|é|ée|ait|ais)|"
    r"surdose|overdose|consommation de"
)
_GERMAN_SMOKE = _words(r"rauch(?:e|st|t|en|te|ten)|geraucht")
_GERMAN_COCAINE = _words(r"schnupf(?:e|st|t|en|te|ten)|geschnupft|zieh(?:e|st|t|en)|gezogen|eine line")

# PNSD glossary, Larousse (héroïne has two senses), EUDA specifications in German.
# https://pnsd.sanidad.gob.es/profesionales/publicaciones/catalogo/bibliotecaDigital/publicaciones/pdf/guiaDrogas.pdf#page=81
# https://www.larousse.fr/dictionnaires/francais-arabe/h%C3%A9ro%C3%AFne/19616
# https://www.euda.europa.eu/system/files/media/publications/documents/14413/EQDP_Annex_Methdological_Guidelines_01102021_DE.pdf#page=69
_CONTEXT_RULES = (
    (_words(r"porros?|canutos?|hierba"), _SPANISH_SMOKE, _SPANISH_LITERAL),
    (_words(r"farlopa|perico|nieve"), _SPANISH_COCAINE, _words(r"loro|ladera|monta[ñn]a|invierno|esqu[ií]")),
    (_words(r"hero[ií]nas?"), _SPANISH_HEROIN, _words(r"novela|pel[ií]cula|cuento|personaje|protagonista|hero[ií]na nacional")),
    (_words(r"[ée]xtasis"), _words(r"pastillas?|comprimidos?|mdma|sobredosis"), _words(r"m[íi]stico|religioso|espiritual")),
    (_words(r"herbe|shit"), _FRENCH_SMOKE, _words(r"jardin|pelouse|tondre|fines herbes|cuisine")),
    (_words(r"neige"), _FRENCH_COCAINE, _words(r"hiver|montagne|ski|il neige|il tombe de la neige")),
    (_words(r"h[ée]ro[iï]nes?"), _FRENCH_HEROIN, _words(r"roman|film|conte|personnage|protagoniste|h[ée]ro[iï]ne nationale")),
    (_words(r"gras"), _GERMAN_SMOKE, _words(r"rasen|garten|wiese|m[äa]h\w*|heu|foie gras|corps gras|en gras")),
    (_words(r"koks|schnee"), _GERMAN_COCAINE, _words(r"hochofen|kohle|kokerei|winter|schneefall|schnee f[äa]llt")),
)
_CONTEXT_BOUNDARY = re.compile(r"[^,;.!?…]+")
_SECTION_LABEL = re.compile(r"\s*\[[^\[\]\n]+\]\s*")
_HANDLE = re.compile(r"(?<!\w)@[\w.-]+")
_GAP = re.compile(
    r"(?:\s|(?:un|una|el|la|los|las|del|de|du|des|une|le|les|"
    r"ein|eine|einen|das|der|den|dem|die|etwas|ich|je|yo)\b|[ld]['’])*",
    re.IGNORECASE,
)
_DRUG_CONTEXT = _words(
    r"sobredosis|narcotr[aá]fico|estupefacientes|surdose|stup[ée]fiants|"
    r"[üu]berdosis|rauschgift|cannabis|mdma|fentanyl"
)
# Common words across languages, such as "shit" and "gras", need a linked verb.
_REVIEW_TERMS = _words(r"porros?|farlopa|hero[ií]nas?|h[ée]ro[iï]nes?|[ée]xtasis")


def _linked(clause, term, cues):
    for cue in cues.finditer(clause):
        if cue.end() <= term.start():
            gap = clause[cue.end():term.start()]
        elif term.end() <= cue.start():
            gap = clause[term.end():cue.start()]
        else:
            continue
        if len(gap) <= 24 and _GAP.fullmatch(gap):
            return True
    return False


def language_marks(rows, index):
    """Yield (start, end, color, reason) marks using original character offsets."""
    line = rows[index]
    if _SECTION_LABEL.fullmatch(line):
        return
    handles = [token.span() for token in _HANDLE.finditer(line)]
    for term in _SUBSTANCES.finditer(line):
        in_handle = any(start <= term.start() and term.end() <= end for start, end in handles)
        yield *term.span(), "skip" if in_handle else "red", ""

    neighbours_have_context = any(
        (_SUBSTANCES.search(rows[i]) or _DRUG_CONTEXT.search(rows[i]))
        for i in (index - 1, index + 1)
        if 0 <= i < len(rows) and not _SECTION_LABEL.fullmatch(rows[i])
    )
    for part in _CONTEXT_BOUNDARY.finditer(line):
        clause = part.group()
        local_context = _SUBSTANCES.search(clause) or _DRUG_CONTEXT.search(clause)
        for terms, cues, literal in _CONTEXT_RULES:
            for term in terms.finditer(clause):
                start = part.start() + term.start()
                end = part.start() + term.end()
                if literal.search(clause) or any(left <= start and end <= right for left, right in handles):
                    yield start, end, "skip", ""
                elif _linked(clause, term, cues):
                    yield start, end, "red", ""
                elif _REVIEW_TERMS.fullmatch(term.group()):
                    if local_context:
                        yield start, end, "yellow", "Сленг или омоним. Уточни значение по контексту строки"
                    elif neighbours_have_context:
                        yield start, end, "yellow", "Возможная связь с соседней строкой. Уточни контекст"
