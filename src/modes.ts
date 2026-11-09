// Decides, from the spoken question, how the answer should look.
//
// Default is "brief": the answer and nothing else. "detailed" (steps or an
// explanation) only when the question explicitly asks for it.
//
// How it works:
//  1. Opt-outs ("just the answer", "no long explanation", "don't show the steps")
//     are cut out of the text. Each one cancels only the words it covers, so
//     "step by step, no explanation" still asks for steps.
//  2. What is left is searched for an explicit request (DETAIL_PATTERNS).
//
// The patterns are long because people say the same thing many ways, and many
// trigger words have ordinary meanings ("steps" at a shrine, "proof" of address,
// a "detailed" map). test/fixtures/modes-phrasings.json holds about 1,060 labeled
// phrasings that every change must keep passing.

export type AnswerMode = 'brief' | 'detailed';
export type Effort = 'low' | 'medium';

// ---------------------------------------------------------------------------
// "steps" counts only as the thing asked for ("give me the steps", "with steps",
// "what are the steps", "steps?"), never stairs or a step count
// ("lots of steps at Fushimi Inari", "10,000 steps a day").

const STEPS_DET = String.raw`(?:(?:the|all|your|some|more|those|these|its|each|every|any|of)\s+)*`;
const NOT_A_PLACE = String.raw`(?!\s+(?:at|up|down|near|in front of|outside|inside|on the way)\b|\s+from\s+(?:the\s+)?(?:main\s+|front\s+|back\s+)?(?:gate|entrance|exit|station|street|road|platform|parking|car park|top|bottom)\b|\s+(?:cleared|covered|closed|open)\b|,?\s+(?:or|and)\s+(?:an?\s+)?(?:elevators?|escalators?|lifts?|ramps?|slopes?|stairs)\b)`;
const NOT_TO_A_PLACE = String.raw`(?!\s+to\s+(?:the|a|an)\s+(?!(?:solution|answer|problem|question|equation|integral|derivative|proof)\b))`;
// "do they show the steps", "my teacher said show your work": describing someone else, not asking.
const NOT_SOMEONE_ELSE = String.raw`(?<!\b(?:they|people|he|she|staff|guides?|tourists?|visitors?|monks?|said|says|told (?:me|us) to|wants? (?:me|us) to|asks? (?:me|us) to)\s)`;

const STEPS_REQUESTS: RegExp[] = [
  String.raw`${NOT_SOMEONE_ELSE}\b(?:give|giving|show|showing|tell|list|listing|send|include|including|add|write|writing|name|describe|outline|break|repeat|redo|recap|summari[sz]e|review|explain)\s+(?:me\s+|us\s+)?${STEPS_DET}(?:\w+\s+)?steps\b${NOT_A_PLACE}`,
  String.raw`\b(?:go|going|walk|walking|run|running|talk|take\s+(?:me|us))\s+(?:me\s+|us\s+)?(?:through|over)\s+${STEPS_DET}(?:\w+\s+)?steps\b${NOT_A_PLACE}`,
  String.raw`\b(?:lay|laying|spell|spelling|set|map|write|writing|type|print)\s+out\s+${STEPS_DET}(?:\w+\s+)?steps\b${NOT_A_PLACE}`,
  String.raw`${NOT_SOMEONE_ELSE}\b(?:need|want|see|get|have|like)\s+(?:(?:the|all|your|some|more|those|these|its)\s+)+(?:\w+\s+)?steps\b${NOT_A_PLACE}`,
  String.raw`(?<!\b(?:route|way|path|exit|entrance|trail|option|one|places?|shrines?|temples?|stations?)\s)\b(?:with|plus)\s+(?:(?:the|all|your|some|more|full|detailed|clear|complete|working|written|each|every|of)\s+)*steps\b${NOT_A_PLACE}`,
  String.raw`\bwhat(?:'re)?\s+(?:(?:are|were|is|was|would|will|should|could|might)\s+)?(?:be\s+)?(?:(?:the|your|all|of)\s+)+(?:\w+\s+)?steps\b${NOT_A_PLACE}(?!\s+like\b)${NOT_TO_A_PLACE}`,
  String.raw`\bwhat steps\b|\bwhich steps (?:did|do|does|should|would|will|could|can) (?:you|i|we|one)\b`,
  String.raw`\b(?:do|redo|repeat|show)\s+(?:(?:the|all the|those|your)\s+)?steps\s+again\b|\bbreak\s+${STEPS_DET}(?:\w+\s+)?steps\s+down\b`,
  String.raw`^(?:(?:and|now|ok|okay|so|but|then|also|please|what about|how about),?\s+)*(?:(?:the|your|some|more|all the|all your)\s+)?steps\b${NOT_A_PLACE}${NOT_TO_A_PLACE}`,
  String.raw`\bsteps\s+(?:please|included|shown|too|as well)\b`,
].map((source) => new RegExp(source));

// ---------------------------------------------------------------------------
// Explicit requests for working or explanation.

const DETAIL_PATTERNS: RegExp[] = [
  // "step by step" (not "a step by step solutions manual")
  /\bstep[\s-]*by[\s-]*step\b(?!\s+(?:solutions?\s+)?(?:manual|manuals|guide|guides|tutorial|tutorials|book|books|video|videos|instructions?|recipe|recipes|course|courses)\b)/,
  ...STEPS_REQUESTS,
  // "then the steps", "and your steps"
  new RegExp(String.raw`\b(?:then|and|plus|also|with)\s+(?:the|your)\s+steps\b${NOT_A_PLACE}`),
  // "where did the 2x come from?", "where'd the 42 come from" (not the origin of a word or custom)
  /\bwhere(?: did|'?d) (?:the|that|this|you get the|you get that)\s+(?!(?:word|name|term|phrase|tradition|custom|festival|dish|food|idea|saying)\b).{0,40}?\bcome from\b/,
  // "go over it again"
  /\bgo over (?:it|that|this|them)\b/,
  // "wait, how?"
  /^(?:(?:wait|huh|um|uh|okay|ok|so|but|hold on|sorry),?\s+)*how\s*\??$/,
  // "I want to actually understand this"
  /\b(?:want|need) to (?:actually |really |fully )?understand\b/,
  // "the way my teacher writes it on the board, every line"
  /\b(?:write|writes|writing|show|showing|give|with)\b.{0,40}\b(?:every|each) line\b/,
  /\b(each|every) step\b/,
  // "show your work", "show me the calculations", "show how" (not "show how much ...",
  // not "do they show the steps of the tea ceremony")
  new RegExp(
    String.raw`${NOT_SOMEONE_ELSE}\bshow\s+(?:me\s+|us\s+)?(?:(?:the|your|all|all the|all your|all of the|all of your|some|every|each|more|full|complete|whole|entire|detailed)\s+)*(?:work|working|steps?|process|method|math|calculations?|reasoning|derivation)\b(?!\s+of\s+(?:the\s+)?(?:tea|ceremony|dance|festival|show|performance|ritual)\b)|\bshow how\b(?! (?:much|many|far|long|old|big|late|early)\b)`,
  ),
  // "show me how" (not "show me how to say/get to ...", not "show me how much")
  /\bshow me how\b(?! (?:much|many|far|long|old|big|late|early)\b| to (?:say|pronounce|spell|greet|get (?:to|from|there|back|home|around)|go (?:to|from))\b| to\b.{0,40}\bin (?:japanese|katakana|hiragana|kanji|romaji)\b)/,
  /\bworked (solution|example|out)\b/,
  // "write it out", "write down each line" (not "I want to write it down", not "write it in kanji")
  /(?<!\b(?:want|need|have|got|going|gonna|wanna|gotta|able) to )\bwrite\b.{0,20}\b(?:out|down)\b(?!.{0,30}\b(?:in (?:kanji|katakana|hiragana|japanese|romaji)|on (?:the |my |a )?(?:form|card|landing card|customs form|arrival card))\b)/,
  // "like I would on paper" (not a paper ticket, not "on paper, X is faster")
  /(?<!^(?:(?:um|uh|so|okay|ok|well),?\s)?|[.?!]\s)(?<!\b(?:ticket|tickets|pass|passes|copy|copies|reservation|booking|visa|itinerary|receipt|printed|voucher|vouchers|form|forms)\s|\b(?:need|have|bring|carry|keep|print|show) (?:it|them|one|a copy)\s)\bon paper\b(?!,?\s+or\b)/,
  // "explain ..." (not "how do I explain that to the front desk", not Postgres's EXPLAIN command)
  /^(?!.*\b(?:do|should|must|would) (?:i|we) (?:need to |have to )?explain\b)(?!.*\bhow (?:do|can|should|would|could) (?:i|we) (?:explain|say)\b.*\b(?:to (?:the|a|an|my|our)\s+\w+|in japanese)\b)(?!.*\bhow (?:do|can|should|would|could) (?:i|we) explain (?:to|my|that (?:i|i'm|we))\b).*(?:\bexplain\b(?!\s+(?:command|statement|plan|keyword|query|analyze|output|function|clause)\b)|\b(?:want|like|need|get|have) (?:it|that|this|them) explained\b)/,
  // "explanation" (not "is there an English explanation at the temple")
  /(?<!\b(?:english|japanese|written|audio|printed)\s)\bexplanation\b(?!\s+(?:at|on|in)\s+(?:the\s+)?(?:\w+\s+)?(?:sign|signs|museum|temple|shrine|station|exhibit|plaque|board)\b)/,
  // "walk me through it", "go through the solution"
  /\b(?:walk|talk|run)\s+(?:me|us)\s+through\b|\b(?:walk|go|run|take\s+(?:me|us))\s+through\s+(?:it|this|that|them|the\s+(?:solution|problem|steps|math|working|work|derivation|proof|calculation|process|answer))\b/,
  // "break it down", "give me a full breakdown"
  /(?<!\b(?:don'?t|do not|no need to|not)\s)\bbreak\s+(?:it|this|that|them)\s+(?:\w+\s+)?down\b|\bbreak\s+down\s+(?:the\s+(?:solution|problem|steps|math|answer|working|calculation|process|equation|formula|cost|costs|price|prices|fare|fares|budget)|how|why|your)\b|(?<!\b(?:don'?t|do not|no need to|not)\s)\b(?:give me|show me|i want|i'd like|can i get|can i have)\s+(?:a|the)\s+(?:full\s+|complete\s+|step[\s-]*by[\s-]*step\s+|detailed\s+)?breakdown\b/,
  // "in detail" (not "does customs go through your bags in detail")
  /(?<!\b(?:check|checks|checked|inspect|inspects|search|searches|go through|goes through|look through|examine|examines)\b.{0,30})\bin(?:to)? (?:more |full |great |a lot of |some |much |greater )?detail\b/,
  // "a detailed answer", "be more detailed", "with steps detailed", "detailed please"
  // (not "a detailed map", "so detailed", "get my car detailed", "detailed balance")
  /\b(?:a|the|your|more|very|super|really|fully|quite|some)\s+detailed\s+(?:answer|explanation|solution|response|reply|version|breakdown|description|walkthrough|steps|working|rundown|derivation|proof)\b|\bdetailed\s+(?:answer|explanation|solution|steps|working|breakdown|walkthrough|derivation|proof)\b|\b(?:be|make it|get|go)\s+(?:more\s+|very\s+|really\s+)?detailed\b|\bsteps\s+detailed\b|^(?:(?:um|uh|okay|ok|so),?\s+)*(?:more\s+)?detailed(?:,?\s+(?:please|pls))?[.!?]?$|\b(?:want|need|like)\s+(?:it|this|that|them)\s+(?:more\s+)?detailed\b/,
  /\bmore details?\b/,
  // "how did you get that?", "how'd you get 2x?"
  /\bhow(?: did|'?d) you (get|find|solve|do|work|figure|calculate|compute|come up|arrive)\b/,
  /\bhow (do|would|can|could|should) (i|you|we|one) (solve|derive|prove|simplify|factor|integrate|differentiate|calculate|compute)\b/,
  // "the full solution", "a longer answer" (not "the full version of Spirited Away")
  /\b(?:full|complete|long|longer|whole|entire),?\s+(?:(?:step[\s-]*by[\s-]*step|worked|written|detailed)\s+)?(?:solution|answer|explanation|working|breakdown|version(?!\s+of\b))\b/,
  // "elaborate" as a verb (not "bento boxes are so elaborate")
  /(?:^|[,.!?:;]\s|\b(?:you|please|pls|and|then|now|just|um|uh|okay|ok)\s)elaborate\b|\belaborate\s+(?:on|more|further|a bit|a little)\b|\bbe more elaborate\b|\bmore elaborate (?:answer|explanation|version|response)\b/,
  // "justify your answer" (not "justify text")
  /\bjustify\b(?!\s+(?:the\s+)?(?:text|paragraphs?|alignment|margins?|cells?|columns?)\b)/,
  // "prove that ..." (not "prove I'm a tourist")
  /(?<!\bdid (?!you\b)\w+ |\bwhen (?:you|we|i|one) )\bprove\b(?! (?:i|i'm|im|my|me|that i|that i'm|you're|your|we|we're|our|it's mine|identity|residency|residence|age|citizenship|eligibility)\b)/,
  // "the proof" (not "proof of address", "waterproof", "is there any proof")
  /(?<!\b(?:earthquake|water|fire|bullet|child|kid|sound|weather|shatter|tamper|rust|fool|idiot|future|leak|shock|scratch|wind|rain|crush|theft|burglar|bomb|pet|dust|stain)[\s-])(?<!\b(?:is there|there's|there is|any|no)\s(?:any\s|a\s)?)(?<!\bwhat\s|\d\s)\bproof\b(?!\s+by\s+(?:induction|contradiction|contrapositive|cases|exhaustion|example|construction)\b)(?!\s+(?:is|are)\s+(?:it|this|that|everclear|sake|vodka|whiske?y|rum|gin|beer|wine|tequila|shochu|soju)\b|\s+(?:alcohol|liquor|spirits?|whiske?y|vodka|rum)\b)(?! of (?:an? |the |my |your )?(?:onward|vaccination|vaccine|address|identity|id|age|residence|residency|purchase|payment|insurance|income|funds|travel|citizenship|stay|booking|reservation|concept|ownership|employment|enrollment|enrolment|return)\b| (?:requirements?|needed|required)\b)/,
  // "derive the formula" (not "where does the word derive from")
  /\bderive\b(?!\s+from\b)/,
  /\bderivation\b(?!\s+of\s+(?:the\s+)?(?:word|name|term|phrase|saying)\b)/,
  /\bteach me\b/,
  /\bhelp me understand\b/,
  // "don't skip any steps", "never skip steps", "without skipping steps", "don't leave out the working"
  /\b(?:don'?t|do not|never|without|please don'?t)\s+(?:skip(?:ping)?|forget(?:ting)?|leav(?:e|ing)\s+out|miss(?:ing)?|drop(?:ping)?)\s+(?:any\s+(?:of\s+)?(?:the\s+|your\s+)?|the\s+|your\s+|all\s+(?:the\s+)?)?(?:steps?|working|work)\b/,
  // "just the steps", "only the working" (not "an elevator, or only steps, at ...")
  /(?<!\bor\s)\b(?:just|only)\s+(?:the\s+|your\s+|show\s+(?:me\s+)?(?:the\s+)?)?(?:steps|working)\b(?!,?\s+(?:at|to|near|up|down)\b)/,
  // "the steps written out"
  /\bsteps\s+(?:written|laid|set|spelled)\s+(?:out|down)\b/,
  // "give me the working"
  /\b(?:give|send|want|need)\s+(?:me\s+|us\s+)?(?:the|your|all the|all your)\s+(?:working|workings)\b/,
  // "don't just give me the answer", "more than just the answer"
  /\b(?:don'?t|do not|not)\s+(?:just|only)\s+(?:(?:give|get|want|need)\s+(?:me\s+)?)?(?:the|an)\s+(?:answer|result|number)\b|\bmore than (?:just )?(?:the|an) answer\b/,
  /\bin[\s-]depth\b|\binto\s+(?:more\s+|greater\s+|some\s+|full\s+)?depth\b/,
  /\bline[\s-]by[\s-]line\b/,
  /\bwork shown\b/,
  /\bexpand on\b/,
  /\bnot (?:enough detail|detailed enough|enough steps)\b/,
  /\bsee\s+(?:your|the|all\s+(?:the|your|of\s+(?:the|your)))\s+(?:work|working)\b(?!\s+(?:of|by|permit|visa)\b)/,
];

// ---------------------------------------------------------------------------
// Opt-outs. Each match is cut out of the text before requests are searched.

const OPT_DET = String.raw`(?:(?:the|a|an|any|anything|something|your|all the|all your|all|so many|too many)\s+)?`;
const OPT_THING = String.raw`(?:steps?|step[\s-]*by[\s-]*step|explanations?|explaining|working|work shown|details?|breakdown|derivation|proofs?)\b`;
const OPT_SIZE = String.raw`(?:(?:too|so|very|super|overly|really|that)\s+)?(?:long[\s-]?ass?|long[\s-]winded|longer|lengthy|long|big|huge|whole|full|complete|detailed|in[\s-]depth|extra|wordy)\b`;
// Shared by the first few patterns: "a long explanation", "the steps", "a detailed answer".
const NEG_THING = String.raw`(?:(?:(?:the|a|an|any|your|all the|all your|all|too much|much|too many|so many)\s+)?(?:(?:(?:too|so|very|super|overly|that)\s+)?(?:(?:long|longer|lengthy|long[\s-]?ass?|long[\s-]winded|big|huge|whole|full|complete|detailed|in[\s-]depth|step[\s-]*by[\s-]*step|extra|wordy)\s+)?(?:steps?|step[\s-]*by[\s-]*step|explanations?|explaining|working|work shown|details?|detailed|breakdown|derivation)\b|(?:(?:too|so|very|super|overly|that)\s+)?(?:(?:long|longer|lengthy|long[\s-]?ass?|long[\s-]winded|big|huge|whole|full|complete|detailed|in[\s-]depth|step[\s-]*by[\s-]*step|extra|wordy)\s+)(?:answer|version|solution|response|reply)\b))`;

const OPT_OUTS: RegExp[] = [
  // "just the answer", "only the result" (not "don't just give me the answer")
  /(?<!\b(?:don'?t|do not|not|more than|rather than|instead of)\s)\b(just|only) (give me )?(the|an) (answer|result|number)\b/,
  /\banswer only\b/,
  // "no long explanation", "without the steps", "skip the explanation", "not in detail"
  new RegExp(
    String.raw`(?<!\b(?:don'?t|do not|never)\s)\b(?:no|not|without|skip|forget|never ?mind|nothing|no need for|less|spare me)\s+(?:${NEG_THING}|(?:too\s+|so\s+|very\s+)?(?:long|detailed|wordy)\b|in\s+(?:much\s+|great\s+|full\s+|any\s+)?(?:detail|depth)\b)(?!\s+enough\b)`,
  ),
  // "don't explain", "you don't have to show your work", "don't go into detail", "don't make it long"
  new RegExp(
    String.raw`\b(?:don'?t|do not|does not|doesn'?t|no need to|not|never|without|stop)\s+(?:(?:need|have|got|want)\s+to\s+|bother\s+|ever\s+|really\s+)?(?:(?:over[\s-]?)?explain(?:ing)?\b|show(?:ing)?\s+(?:me\s+|us\s+)?(?:(?:the|a|an|any|your|all the|all your|all|too much|much|too many|so many)\s+)?(?:steps?|work|working|math|process|method|calculations?|reasoning)\b|give\s+(?:me\s+)?${NEG_THING}|go(?:ing)?\s+(?:into|in)\s+(?:(?:any|much|too much|a lot of|the|more|great|full)\s+)?(?:details?|depth)\b|walk(?:ing)?\s+(?:me\s+|us\s+)?through\b|break(?:ing)?\s+(?:it|this|that|them)\s+(?:\w+\s+)?down\b|(?:go|do\s+(?:it|this|that))\s+step[\s-]*by[\s-]*step\b|write\s+(?:it|this|that|everything|them)\s+(?:all\s+)?(?:out|down)\b|elaborate\b|(?:make\s+it|be)\s+(?:too\s+|so\s+|very\s+)?(?:long|detailed|wordy)\b)`,
  ),
  // "I don't need the steps", "I don't want a detailed answer"
  new RegExp(
    String.raw`\b(?:don'?t|do not|doesn'?t|does not)\s+(?:really\s+)?(?:need|want)\s+(?:to\s+(?:see|hear|read|get)\s+)?(?:(?:it|them|this|that)\s+)?${NEG_THING}`,
  ),
  /\btoo (?:long|detailed|wordy|much detail)\b/,
  /\b(?:don'?t|do not|no need to|without|not)\s+(?:go(?:ing)?\s+)?(?:in|into)\s+(?:(?:any|much|too much|a lot of|great|full|the)\s+)?detail\b/,
  /\b(?:no|not|without|don'?t (?:need|want|go))\s+(?:(?:an|the|any)\s+)?in[\s-]depth\b/,
  // "how do you say 'can you write it down' in Japanese": the quoted phrase is not a request
  /\b(?:how (?:do|would|can|could|should) (?:i|you|we) say|how to say|what(?:'s| is) (?:the )?japanese (?:word |phrase |term )?for)\b.*?(?:\bin japanese\b|$)/,
  new RegExp(String.raw`(?<!\b(?:don'?t|do not|never)\s)\b(?:no|not|without|skip|forget|never ?mind|no need for|spare me)\s+${OPT_DET}${OPT_THING}`),
  new RegExp(
    String.raw`(?<!\bwhy\s)\b(?:don'?t|do not|no need to|never|without|not|stop)\s+(?:(?:need|have|got|want)\s+to\s+|bother\s+)?(?:explain(?:ing)?\b|elaborat(?:e|ing)\b|show(?:ing)?\s+(?:me\s+|us\s+)?(?:${OPT_DET}(?:steps?|work|working|math)\b|how\s+you\b)|give\s+(?:me\s+)?${OPT_DET}${OPT_THING}|walk(?:ing)?\s+(?:me\s+|us\s+)?through\b|break(?:ing)?\s+(?:it|this|that|them)\s+down\b|go\s+step[\s-]*by[\s-]*step\b|write\s+(?:it|this|that|them|everything)\s+(?:all\s+)?(?:out|down)\b)(?!\s+enough\b)`,
  ),
  new RegExp(
    String.raw`\b(?:don'?t|do not)\s+(?:really\s+)?(?:need|want)\s+(?:to\s+(?:see|hear|read|get)\s+)?(?:(?:it|them|this|that)\s+(?:explained|broken down|written out|step[\s-]*by[\s-]*step)\b|(?:it\s+)?${OPT_DET}${OPT_THING})`,
  ),
  // "nothing long", "not a long essay", "don't want anything detailed"
  new RegExp(
    String.raw`(?<!\b(?:don'?t|do not|never)\s)\b(?:no|not|without|nothing|less|skip|forget|never ?mind|no need for|spare me|don'?t|do not)\s+(?:(?:need|want|give me)\s+)?${OPT_DET}${OPT_SIZE}(?:\s+(?:answers?|versions?|solutions?|responses?|replies|reply|${OPT_THING}))?(?!\s+enough\b)`,
  ),
  /\b(?:don'?t|do not|never)\s+over[\s-]?explain\w*/,
  /\b(?:not|without|don'?t|do not|no need to)\s+(?:go(?:ing)?\s+)?(?:in|into)\s+(?:(?:too\s+)?much\s+|great\s+|full\s+|any\s+|a lot of\s+)?details?\b/,
  /\b(?:don'?t|do not|doesn'?t|does not|no need to)\s+(?:(?:need|have)\s+to\s+)?(?:be|make\s+it)\s+(?:too\s+|so\s+|very\s+|that\s+)?(?:long|lengthy|detailed|wordy)\b/,
  // "step by step is not needed", "the explanation isn't necessary"
  /\b(?:step[\s-]*by[\s-]*step|(?:the\s+)?steps?|(?:an?\s+|the\s+)?explanations?|(?:the\s+)?working|(?:the\s+)?details?)\s+(?:is|are|isn'?t|aren'?t)\s+(?:not\s+)?(?:needed|necessary|required)\b/,
  // a pronunciation question followed by "show me how" still just wants the pronunciation
  /\b(?:pronounce|pronunciation|how (?:do|would|can|could|should) (?:i|you|we) say)\b.*\bshow me how\b/,
  // A retraction cancels what came before it: "how do I solve for x, wait no, just give me x"
  /^.*\b(?:wait,? no|actually,? no|no wait|never ?mind|scratch that|forget that)\b/,
  // "I don't need you to walk me through it"
  /\b(?:don'?t|do not)\s+(?:need|want)\s+you\s+to\s+(?:walk(?:\s+(?:me|us))?\s+through(?:\s+(?:it|this|that))?|explain(?:\s+(?:it|this|that))?|show\s+(?:me\s+)?(?:the\s+|your\s+)?(?:steps|work|working)|break\s+(?:it|this|that)\s+down|go\s+step[\s-]*by[\s-]*step|write\s+(?:it|this|that)\s+(?:out|down))/,
  // "don't do the whole step by step thing"
  /\b(?:don'?t|do not|no|skip|without)\s+(?:do(?:ing)?\s+)?(?:the\s+)?(?:whole\s+)?step[\s-]*by[\s-]*step(?:\s+thing)?\b/,
].map((pattern) => new RegExp(pattern.source, 'g'));

// After an opt-out is cut, "or/and (the) explanation" right after it belongs to the
// same opt-out: "no steps or explanation", "skip the steps and the explanation",
// "don't explain or show steps".
const CUT = '⊘';
const OPT_OUT_TAIL = new RegExp(
  String.raw`${CUT}\s*,?\s*(?:or|and|nor)\s+(?:(?:show(?:ing)?|give|giving|any)\s+(?:me\s+)?)?(?:(?:the|an?|any|your)\s+)?(?:steps?|step[\s-]*by[\s-]*step|explanations?|explaining|working|work|details?)\b`,
  'g',
);

// ---------------------------------------------------------------------------
// Math detection (only affects how hard Claude thinks, never what is shown).

const MATH_SYMBOLS = /[0-9+*/^=√π∫²³×÷%]/;
const MATH_WORDS =
  /\b(?:anti|arc)?(plus|minus|times|multiplied|divided|equals?|squared|cubed|power|exponents?|roots?|derivatives?|differentiate|integrals?|integrate|limit|solve|equation|factor|factorise|factorize|simplify|expand|evaluate|sine|sin|sinh|cosine|cos|cosh|tangent|tan|tanh|secant|sec|cosecant|csc|cotangent|cot|log|logarithm|ln|percent|percentage|fraction|matrix|matrices|vectors?|probability|sum|average|median|slope|area|volume|perimeter|radius|diameter|circumference|polynomial|quadratic|linear|transforms?|series|pi|eigen\w*|determinant|factorial|gradient|hypotenuse|convergent|divergent|converges?|diverges?|cross product|dot product|e to the|formula|arc length|theorem|graph theory|prove|proofs?)\b/;

const normalize = (text: string) => text.toLowerCase().replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();

export function answerMode(question: string): AnswerMode {
  let q = normalize(question);
  for (const pattern of OPT_OUTS) q = q.replace(pattern, ` ${CUT} `);
  let previous = '';
  while (previous !== q) {
    previous = q;
    q = q.replace(OPT_OUT_TAIL, CUT);
  }
  return DETAIL_PATTERNS.some((pattern) => pattern.test(q)) ? 'detailed' : 'brief';
}

/**
 * What the words alone settle:
 *  - "detailed": an explicit request for the working ("step by step", "how'd you get that?")
 *  - "brief": an explicit opt-out with no request ("just the answer", "no long explanation")
 *  - "auto": neither. Claude decides under the same rule ("only when explicitly asked"),
 *    which covers the endless other ways people ask ("unpack that", "do it the long way").
 */
export type Steering = AnswerMode | 'auto';

export function steering(question: string): Steering {
  if (answerMode(question) === 'detailed') return 'detailed';
  const q = normalize(question);
  return OPT_OUTS.some((pattern) => q.search(pattern) >= 0) ? 'brief' : 'auto';
}

export function looksLikeMath(question: string): boolean {
  const q = normalize(question);
  return MATH_SYMBOLS.test(q) || MATH_WORDS.test(q);
}

const FOLLOW_UP_MAX_WORDS = 8;

/**
 * How hard Claude thinks before answering. Math and requested working get more
 * thought (accuracy); everything else stays fast. Only the answer is shown
 * either way, so extra thinking never makes the display longer.
 *
 * `previous` is the effort of the question before. A short follow-up to a math
 * question ("are you sure?", "that's wrong, try again") keeps the extra thinking:
 * a re-check is where accuracy matters most.
 */
export function effortFor(question: string, mode: Steering, previous?: Effort): Effort {
  if (mode === 'detailed' || looksLikeMath(question)) return 'medium';
  const words = question.trim().split(/\s+/).filter(Boolean).length;
  if (previous === 'medium' && words <= FOLLOW_UP_MAX_WORDS) return 'medium';
  return 'low';
}
