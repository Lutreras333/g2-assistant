// Decides, from the spoken question, how the answer should look.
//
// Default is "brief": the answer and nothing else. "detailed" (steps or an
// explanation) when the question explicitly asks for it. Claude may also show the
// working, unasked, for a problem that obviously needs it (a hard antiderivative, a
// proof); that judgment is Claude's (see ASK_SYSTEM), not these patterns'.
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
export type Effort = 'low' | 'medium' | 'high';

// ---------------------------------------------------------------------------
// "steps" counts only as the thing asked for ("give me the steps", "with steps",
// "what are the steps", "steps?"), never stairs or a step count
// ("lots of steps at Fushimi Inari", "10,000 steps a day").

const STEPS_DET = String.raw`(?:(?:the|all|your|some|more|those|these|its|each|every|any|of)\s+)*`;
const NOT_A_PLACE = String.raw`(?!\s+(?:at|up|down|near|in front of|outside|inside|on the way)\b|\s+from\s+(?:the\s+)?(?:main\s+|front\s+|back\s+)?(?:gate|entrance|exit|station|street|road|platform|parking|car park|top|bottom)\b|\s+(?:cleared|covered|closed|open)\b|,?\s+(?:or|and)\s+(?:an?\s+)?(?:elevators?|escalators?|lifts?|ramps?|slopes?|stairs)\b)`;
const NOT_TO_A_PLACE = String.raw`(?!\s+to\s+(?:the|a|an)\s+(?!(?:solution|answer|problem|question|equation|integral|derivative|proof)\b))`;
// "do they show the steps", "my teacher said show your work": describing someone else, not asking.
const NOT_SOMEONE_ELSE = String.raw`(?<!\b(?:they|people|he|she|staff|guides?|tourists?|visitors?|monks?|said|says|told (?:me|us) to|wants? (?:me|us) to|asks? (?:me|us) to)\s)`;

// "Steps?", "so, the steps": the bare word at the start of what was said.
const LEADING_STEPS = new RegExp(
  String.raw`^(?:(?:and|now|ok|okay|so|but|then|also|please|what about|how about),?\s+)*(?:(?:the|your|some|more|all the|all your)\s+)?steps\b${NOT_A_PLACE}${NOT_TO_A_PLACE}`,
);

const STEPS_REQUESTS: RegExp[] = [
  ...[
    String.raw`${NOT_SOMEONE_ELSE}\b(?:give|giving|show|showing|tell|list|listing|send|include|including|add|write|writing|name|describe|outline|break|repeat|redo|recap|summari[sz]e|review|explain)\s+(?:me\s+|us\s+)?${STEPS_DET}(?:\w+\s+)?steps\b${NOT_A_PLACE}`,
    String.raw`\b(?:go|going|walk|walking|run|running|talk|take\s+(?:me|us))\s+(?:me\s+|us\s+)?(?:through|over)\s+${STEPS_DET}(?:\w+\s+)?steps\b${NOT_A_PLACE}`,
    String.raw`\b(?:lay|laying|spell|spelling|set|map|write|writing|type|print)\s+out\s+${STEPS_DET}(?:\w+\s+)?steps\b${NOT_A_PLACE}`,
    String.raw`${NOT_SOMEONE_ELSE}\b(?:need|want|see|get|have|like)\s+(?:(?:the|all|your|some|more|those|these|its)\s+)+(?:\w+\s+)?steps\b${NOT_A_PLACE}`,
    String.raw`(?<!\b(?:route|way|path|exit|entrance|trail|option|one|places?|shrines?|temples?|stations?)\s)\b(?:with|plus)\s+(?:(?:the|all|your|some|more|full|detailed|clear|complete|working|written|each|every|of)\s+)*steps\b${NOT_A_PLACE}`,
    String.raw`\bwhat(?:'re)?\s+(?:(?:are|were|is|was|would|will|should|could|might)\s+)?(?:be\s+)?(?:(?:the|your|all|of)\s+)+(?:\w+\s+)?steps\b${NOT_A_PLACE}(?!\s+like\b)${NOT_TO_A_PLACE}`,
    String.raw`\bwhat steps\b|\bwhich steps (?:did|do|does|should|would|will|could|can) (?:you|i|we|one)\b`,
    String.raw`\b(?:do|redo|repeat|show)\s+(?:(?:the|all the|those|your)\s+)?steps\s+again\b|\bbreak\s+${STEPS_DET}(?:\w+\s+)?steps\s+down\b`,
  ].map((source) => new RegExp(source)),
  LEADING_STEPS,
  /\bsteps\s+(?:please|included|shown|too|as well)\b/,
];

// Named because steering() treats them specially (see BARE_REQUESTS and WEAK_FOR_CODE).
// "step by step" (not "a step by step solutions manual")
const STEP_BY_STEP =
  /\bstep[\s-]*by[\s-]*step\b(?!\s+(?:solutions?\s+)?(?:manual|manuals|guide|guides|tutorial|tutorials|book|books|video|videos|instructions?|recipe|recipes|course|courses)\b)/;
// "explanation" (not "is there an English explanation at the temple")
const EXPLANATION =
  /(?<!\b(?:english|japanese|written|audio|printed)\s)\bexplanation\b(?!\s+(?:at|on|in)\s+(?:the\s+)?(?:\w+\s+)?(?:sign|signs|museum|temple|shrine|station|exhibit|plaque|board)\b)/;
// "the way my teacher writes it on the board, every line"
const EVERY_LINE = /\b(?:write|writes|writing|show|showing|give|with)\b.{0,40}\b(?:every|each) line\b/;
const EACH_STEP = /\b(each|every) step\b/;
// "write it out", "write down each line" (not "I want to write it down", not "write it in kanji")
const WRITE_OUT =
  /(?<!\b(?:want|need|have|got|going|gonna|wanna|gotta|able) to )\bwrite\b.{0,20}\b(?:out|down)\b(?!.{0,30}\b(?:in (?:kanji|katakana|hiragana|japanese|romaji)|on (?:the |my |a )?(?:form|card|landing card|customs form|arrival card))\b)/;
const LINE_BY_LINE = /\bline[\s-]by[\s-]line\b/;

// ---------------------------------------------------------------------------
// Explicit requests for working or explanation.

const DETAIL_PATTERNS: RegExp[] = [
  STEP_BY_STEP,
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
  EVERY_LINE,
  EACH_STEP,
  // "show your work", "show me the calculations", "show how" (not "show how much ...",
  // not "do they show the steps of the tea ceremony")
  new RegExp(
    String.raw`${NOT_SOMEONE_ELSE}\bshow\s+(?:me\s+|us\s+)?(?:(?:the|your|all|all the|all your|all of the|all of your|some|every|each|more|full|complete|whole|entire|detailed)\s+)*(?:work|working|steps?|process|method|math|calculations?|reasoning|derivation)\b(?!\s+of\s+(?:the\s+)?(?:tea|ceremony|dance|festival|show|performance|ritual)\b)|\bshow how\b(?! (?:much|many|far|long|old|big|late|early)\b)`,
  ),
  // "show me how" (not "show me how to say/get to ...", not "show me how much")
  /\bshow me how\b(?! (?:much|many|far|long|old|big|late|early)\b| to (?:say|pronounce|spell|greet|get (?:to|from|there|back|home|around)|go (?:to|from))\b| to\b.{0,40}\bin (?:japanese|katakana|hiragana|kanji|romaji)\b)/,
  /\bworked (solution|example|out)\b/,
  WRITE_OUT,
  // "like I would on paper" (not a paper ticket, not "on paper, X is faster")
  /(?<!^(?:(?:um|uh|so|okay|ok|well),?\s)?|[.?!]\s)(?<!\b(?:ticket|tickets|pass|passes|copy|copies|reservation|booking|visa|itinerary|receipt|printed|voucher|vouchers|form|forms)\s|\b(?:need|have|bring|carry|keep|print|show) (?:it|them|one|a copy)\s)\bon paper\b(?!,?\s+or\b)/,
  // "explain ..." (not "how do I explain that to the front desk", not Postgres's EXPLAIN command)
  /^(?!.*\b(?:do|should|must|would) (?:i|we) (?:need to |have to )?explain\b)(?!.*\bhow (?:do|can|should|would|could) (?:i|we) (?:explain|say)\b.*\b(?:to (?:the|a|an|my|our)\s+\w+|in japanese)\b)(?!.*\bhow (?:do|can|should|would|could) (?:i|we) explain (?:to|my|that (?:i|i'm|we))\b).*(?:\bexplain\b(?!\s+(?:command|statement|plan|keyword|query|analyze|output|function|clause)\b)|\b(?:want|like|need|get|have) (?:it|that|this|them) explained\b)/,
  EXPLANATION,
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
  LINE_BY_LINE,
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
  /(?<!\b(?:don'?t|do not|not|more than|rather than|instead of)\s)\b(just|only) ((?:give|tell|show|send) (?:me|us) )?(the|an) (answer|result|number)\b/,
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
  // "how do you say 'can you write it down' in Japanese": the phrase to translate is not a
  // request. The cut ends at "in japanese" or the end of that sentence, so a request after
  // it still counts ("How do I say excuse me? Explain the difference ...").
  /\b(?:how (?:do|would|can|could|should) (?:i|you|we) say|how to say|what(?:'s| is) (?:the )?japanese (?:word |phrase |term )?for)\b.*?(?:\bin japanese\b|[.?!](?=\s|$)|$)/,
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
  // "explanation not needed", "steps aren't important", "explanation unnecessary". A negation
  // is required: "an explanation is needed" asks for one.
  /\b(?:step[\s-]*by[\s-]*step|(?:the\s+|your\s+|any\s+|all\s+(?:the\s+)?)?steps?|(?:an?\s+|the\s+|any\s+|your\s+)?explanations?|(?:the\s+)?working|(?:the\s+)?details?|(?:the\s+)?breakdown)(?:(?:'s|\s+(?:is|are|was|were))?\s+(?:really\s+|even\s+|totally\s+)?not\s+(?:really\s+|even\s+)?|\s+(?:isn'?t|aren'?t|wasn'?t|weren'?t)\s+(?:really\s+|even\s+)?)(?:needed|necessary|required|important|wanted|helpful)\b|\b(?:step[\s-]*by[\s-]*step|(?:the\s+|your\s+|any\s+)?steps?|(?:an?\s+|the\s+|any\s+)?explanations?|(?:the\s+)?working|(?:the\s+)?details?)(?:'s|\s+(?:is|are))?\s+(?:unnecessary|unneeded|optional|pointless)\b/,
  // a pronunciation question followed by "show me how" still just wants the pronunciation
  /\b(?:pronounce|pronunciation|how (?:do|would|can|could|should) (?:i|you|we) say)\b.*\bshow me how\b/,
  // "leave out the explanation", "cut the steps", "I'm not asking for an explanation",
  // "I don't care about the steps" (not "don't leave out the working", which asks for it)
  new RegExp(
    String.raw`(?<!\b(?:don'?t|do not|never|without|please don'?t|not)\s)\b(?:leav(?:e|ing)\s+out|cut|drop|lose|ditch|hold|save|minus)\s+${OPT_DET}${OPT_THING}|\bnot\s+(?:asking|looking)\s+for\s+${OPT_DET}${OPT_THING}|\b(?:don'?t|do not)\s+care\s+(?:about|for)\s+${OPT_DET}${OPT_THING}`,
  ),
  // The user describing their own work: "I know how to do it step by step", "I already did it step by step"
  /\b(?:i|we)(?:'ve|\s+have)?\s+(?:already\s+)?(?:know how to (?:do|solve|work out)|did|done|worked out|solved|went through)\s+(?:it|this|that|them)\s+(?:already\s+)?(?:myself\s+)?step[\s-]*by[\s-]*step\b/,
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

/** Cut every opt-out (and the "or explanation" tail that belongs to it) out of normalized text. */
function cutOptOuts(q: string): string {
  let cut = q;
  for (const pattern of OPT_OUTS) cut = cut.replace(pattern, ` ${CUT} `);
  let previous = '';
  while (previous !== cut) {
    previous = cut;
    cut = cut.replace(OPT_OUT_TAIL, CUT);
  }
  return cut;
}

/**
 * What the words alone settle:
 *  - "detailed": an explicit request for the working ("step by step", "how'd you get that?")
 *  - "brief": an explicit opt-out with no request ("just the answer", "no long explanation")
 *  - "auto": neither. Claude decides: steps when the user asks in any of the endless other
 *    ways ("unpack that", "do it the long way"), or when the problem is one that obviously
 *    needs working on paper (a hard antiderivative, a proof).
 */
export type Steering = AnswerMode | 'auto';

// A bare trigger word asks on its own ("Steps?", "explanation please"), but not when a
// negation that no opt-out recognised is still in the sentence ("explanation? not needed"):
// then Claude, which reads the whole sentence, decides.
const BARE_REQUESTS = new Set<RegExp>([STEP_BY_STEP, LEADING_STEPS, EXPLANATION]);
const NEGATION = /\b(?:not|without|unnecessary|unneeded|optional)\b|\bnever\b(?!\s*mind)|n't\b/;

// In a request for a program, "line by line" or "each step" usually describes what the
// program prints ("write a program that prints the stars line by line"): Claude decides.
const CODE_REQUEST = /\b(?:write|code|create|make|give me|implement)\b.{0,60}\b(?:program|function|code|script|method|class|loop|struct)\b/;
const WEAK_FOR_CODE = new Set<RegExp>([EVERY_LINE, EACH_STEP, WRITE_OUT, LINE_BY_LINE]);

function wordsSteering(q: string): Steering {
  const cut = cutOptOuts(q);
  const requests = DETAIL_PATTERNS.filter((pattern) => pattern.test(cut));
  if (requests.length) {
    if (requests.every((p) => BARE_REQUESTS.has(p)) && NEGATION.test(cut)) return 'auto';
    if (CODE_REQUEST.test(cut) && requests.every((p) => WEAK_FOR_CODE.has(p))) return 'auto';
    return 'detailed';
  }
  return OPT_OUTS.some((pattern) => q.search(pattern) >= 0) ? 'brief' : 'auto';
}

// A spoken self-correction. "never mind" / "forget that" count only as a clause of their
// own, so "never mind the units" is not one.
const RETRACTION = /\b(?:(?:wait,? no|actually,? no|no wait|scratch that)\b|(?:never ?mind|forget (?:that|it))(?=\s*(?:[,.;:!?]|$)))/g;

export function steering(question: string): Steering {
  const q = normalize(question);
  let end = -1;
  for (const match of q.matchAll(RETRACTION)) end = (match.index ?? 0) + match[0].length;
  if (end < 0) return wordsSteering(q);
  // After a self-correction, the words after it decide when they can.
  const after = q.slice(end);
  const settled = wordsSteering(after);
  if (settled !== 'auto') return settled;
  // "wait no, just give me x" is answer-only, unless it goes on to ask how ("just unpack that").
  if (
    /^\W*(?:just|only)\b(?!.*\b(?:how|why|steps?|work|working|explain\w*|through|unpack\w*|long way|reasoning|process|see)\b)/.test(
      after,
    )
  ) {
    return 'brief';
  }
  return 'auto';
}

/** The words-only view: "detailed" when the words settle it as a request, otherwise "brief". */
export function answerMode(question: string): AnswerMode {
  return steering(question) === 'detailed' ? 'detailed' : 'brief';
}

export function looksLikeMath(question: string): boolean {
  const q = normalize(question);
  return MATH_SYMBOLS.test(q) || MATH_WORDS.test(q);
}

const FOLLOW_UP_MAX_WORDS = 8;

// Problems whose working runs several lines on paper and where a slip anywhere spoils the
// answer: the calculus course (derivative tests, L'Hôpital, curve sketching, optimization,
// antiderivatives, Riemann sums, definite integrals), series, proofs, differential
// equations. These get the most thinking. "limit" and "series" need their calculus
// wording, so "speed limit" and "the Mario series" stay fast.
const HARD_MATH =
  /∫|\b(?:integra(?:l|ls|te|ting|tion)|anti[\s-]?derivatives?|limits? (?:as|of)|(?:power|taylor|maclaurin|infinite|geometric|fourier|alternating) series|series (?:converge|diverge)s?|converges?|diverges?|prove (?:that|the|this|it|if|for|by)|proof (?:that|of the|by)|differential equations?|systems? of (?:linear )?equations|simultaneous equations|eigen\w*|laplace|partial fractions|by parts|implicit differentiation|related rates|optimi[sz]\w*|maximi[sz]\w*|minimi[sz]\w*|arc length|volume of revolution|(?:double|triple|line|surface) integrals?|(?:chain|product|quotient) rule|l'?h[oô]pital|indeterminate|(?:first|second) derivative test|critical (?:points?|numbers?|values?)|(?:local|relative|absolute|global) (?:max|min)\w*|increasing or decreasing|(?:increasing|decreasing) on|where .{0,30}(?:increasing|decreasing)|concav\w*|inflection|asymptotes?|(?:sketch|graph) (?:the )?(?:curve|function|graph of)|curve sketch\w*|intercepts|initial value|(?:position|velocity|acceleration) (?:function|of|is|at)|riemann|sigma notation|(?:left|right|midpoint) (?:endpoint|rectangles?|sums?|rule)|definite integrals?|(?:signed |net )?area (?:under|between|bounded)|fundamental theorem)\b/;

// Programming questions are full of exact requirements (your C rules), so they get
// the same extra thinking as math, whether or not a number was spoken.
const CODE_TOPIC =
  /\b(?:program|function|code|coding|array|loop|recursi\w*|pointer|struct|stack|queue|linked list|printf|scanf|compil\w*|algorithm|python|java|javascript|syntax|debug\w*|bug)\b/;

/**
 * How hard Claude thinks before answering. Math, code and requested working get
 * more thought (accuracy), and calculus-heavy problems and proofs the most ("high");
 * everything else stays fast. Only the answer is shown either way, so extra thinking
 * never makes the display longer.
 *
 * `previous` is the effort of the question before. A follow-up to a math or code
 * question ("are you sure?", "where's that number coming from? I don't see it")
 * keeps the extra thinking: a re-check is where accuracy matters most.
 */
export function effortFor(question: string, mode: Steering, previous?: Effort): Effort {
  const q = normalize(question);
  const words = q.split(' ').filter(Boolean).length;
  const refersBack = /\b(?:that|it|there|this|you)\b/.test(q) && !/\d/.test(q);
  const followUp = words <= FOLLOW_UP_MAX_WORDS || refersBack;
  if (HARD_MATH.test(q) || (previous === 'high' && followUp)) return 'high';
  if (mode === 'detailed' || looksLikeMath(question) || CODE_TOPIC.test(q)) return 'medium';
  if (previous === 'medium' && followUp) return 'medium';
  return 'low';
}
