"""The chatbot's whole world: questions about Plasticity and the answer the contract should give.

Each topic is one answer and the ways people ask for it. `[price]`, `[oracle]`, `[trades]` and
`[steps]` are tool tokens: the model emits them as single tokens, and the chat contract's `live()`
reads the value from the pool (the console fills it in). Everything is lower-case ASCII, because
the tokenizer folds case and drops anything else.

Answers are facts from README.md and docs/DESIGN.md. Change a fact there, change it here, retrain.
"""

TOPICS = [
    ("hello", "hi! i am plasticity's chatbot, a tiny transformer running in a soroban contract. ask me how the fee works.", [
        "hi", "hello", "hey", "hey there", "good morning", "yo", "hello there", "hi there", "greetings", "sup",
    ]),
    ("what", "a liquidity pool on stellar with a neural network inside. the network sets each swap's fee and learns on chain.", [
        "what is plasticity", "what is this", "what does plasticity do", "explain plasticity", "tell me about plasticity",
        "what is this project", "what is plasticity about", "describe plasticity", "plasticity", "what are you building",
        "what is this pool", "summarize plasticity",
    ]),
    ("who", "a 2-layer integer transformer stored in a soroban contract. each word i say is one free read call to the chain.", [
        "who are you", "what are you", "are you an ai", "how do you work", "how does this chatbot work", "are you on chain",
        "where do you run", "is this chatbot on chain", "how does the chat work", "are you real", "what model are you",
        "do you run on a server", "how are your answers made",
    ]),
    ("fee", "fee = 30 bps plus half the network's score, up to 10%. normal trades pay 0.3%, risky trades pay more.", [
        "how does the fee work", "how is the fee set", "what is the fee", "how much is the fee", "what fee do i pay",
        "how are fees calculated", "fee formula", "explain the fee", "why is my fee high", "what decides the fee",
        "how much does a swap cost", "dynamic fee", "what is the fee right now", "why do fees change",
    ]),
    ("toxic", "a trade that won at the pool's expense, judged by reflector's price five minutes later.", [
        "what is a toxic trade", "what does toxic mean", "toxic flow", "what is toxic flow", "define toxic",
        "when is a trade toxic", "what makes a trade toxic", "how is a trade labelled", "what is the label",
        "toxic or benign", "what is a benign trade",
    ]),
    ("settle", "after 60 ledgers, about five minutes, anyone can settle a trade. the contract labels it and the network learns.", [
        "what is settle", "what does settle do", "how does settlement work", "who settles trades", "when is a trade settled",
        "what is settlement", "can i settle a trade", "settle", "how long until settle", "what happens after a swap",
    ]),
    ("learn", "on each settle the output layer moves one step if it was wrong. all of it happens on chain.", [
        "how does it learn", "how does the network learn", "does it learn", "how does training work", "online learning",
        "does the model learn on chain", "how does the network update", "what is learning", "how fast does it learn",
        "does the network change", "how do the weights change",
    ]),
    ("arch", "64 input bits, hidden layers of 64 and 32 units with weights of -1, 0 or +1, and one learning output.", [
        "what is the architecture", "how big is the network", "how many layers", "network architecture",
        "what does the network look like", "what is the neural network", "how many neurons", "layer sizes",
        "what kind of neural network", "what are the weights",
    ]),
    ("inputs", "trade size, distance from reflector's price, recent movement, the trader's edge and the trader's record.", [
        "what are the inputs", "what does the network see", "what features does it use", "inputs", "what data does it use",
        "what does the model look at", "which features", "what goes into the network", "can i fake the inputs",
        "who chooses the inputs",
    ]),
    ("reflector", "reflector is stellar's price oracle. the pool reads it to label trades and to measure each trade's edge.", [
        "what is reflector", "what oracle do you use", "reflector", "where does the price come from", "which oracle",
        "how do you get prices", "what is an oracle", "why reflector", "oracle",
    ]),
    ("price", "the pool's price is [price] pusd per xlm. reflector says [oracle].", [
        "what is the price", "price", "what is the price now", "current price", "xlm price", "what is the pool price",
        "what does reflector say", "price of xlm", "how much is xlm", "pool price vs oracle", "show me the price",
    ]),
    ("trades", "the pool has seen [trades] trades so far.", [
        "how many trades", "how many swaps", "trade count", "how many trades so far", "number of trades",
        "how busy is the pool", "total trades", "how many trades has the pool seen",
    ]),
    ("steps", "the network has taken [steps] learning steps on chain.", [
        "how many learning steps", "how much has it learned", "learning steps", "how many updates",
        "how many times has it learned", "training steps", "how many steps", "steps",
    ]),
    ("passkey", "you sign with a passkey: face id or a fingerprint controls a stellar smart wallet. no seed phrase.", [
        "what is a passkey", "how do i sign", "do i need a wallet", "passkey", "smart wallet", "do i need a seed phrase",
        "what wallet do i need", "how does the wallet work", "face id", "how do i log in", "what is a smart wallet",
    ]),
    ("sponsor", "no. a relay sponsors the network fee, so a new passkey wallet can trade right away.", [
        "do i need xlm", "who pays the gas", "do i pay gas", "who pays transaction fees", "sponsored fees",
        "do i need xlm for fees", "is it free to trade", "what is the relay", "gasless", "who pays for my transaction",
    ]),
    ("admin", "there is none. after the constructor nobody can change the config, the weights or the code.", [
        "is there an admin key", "who is the admin", "can you change the weights", "can the owner change anything",
        "who controls the pool", "is it upgradeable", "can you rug", "admin", "who owns the contract", "can the fee be changed",
        "is it decentralized", "can you upgrade the contract",
    ]),
    ("runmodel", "anyone can call run_model with their own inputs. the contract computes every layer and returns the fee.", [
        "what is run_model", "can i run the model", "run the model", "how do i test the network", "try the model",
        "can i call the network", "infer", "how do i see the score", "run model", "what does run the model do",
    ]),
    ("ai", "an ai agent that trades the pool. before each trade it commits a hash of its decision on chain.", [
        "what is the ai trader", "ai trader", "tell me about the ai trader", "what does the ai do", "is there an ai agent",
        "what is the agent", "which llm", "how does the ai trade", "ai agent", "what model does the ai use",
    ]),
    ("aionchain", "no. the ai trader runs off chain, but its decisions are committed on chain. i am the part that runs on chain.", [
        "is the ai trader on chain", "does the ai run on chain", "is the llm on chain", "where does the ai run",
        "is the ai trustless", "does the ai run on stellar", "is the agent on chain",
    ]),
    ("aiverify", "each decision links to the one before it by hash. press check on chain to recompute it in your browser.", [
        "how do i verify the ai", "can i trust the ai trader", "check on chain", "how are decisions verified",
        "can the ai lie", "can decisions be changed", "what is the decision log", "hash chain", "how do i check a decision",
    ]),
    ("verify", "run npm run verify, npm run audit and npm run verify-deployment. each one checks the live contract.", [
        "how can i verify", "how do i trust this", "how can i check it", "verify", "is it verifiable", "prove it",
        "how do i check the contract", "audit", "what does npm run audit do", "how do i verify the deployment",
        "is the code on chain the same",
    ]),
    ("data", "the hidden layers were trained on 18,277 real mainnet trades and 776 testnet trades.", [
        "what was it trained on", "training data", "how was it trained", "what data trained the network",
        "how many trades trained it", "was it trained on real data", "mainnet data", "where does the training data come from",
    ]),
    ("pusd", "pusd is a test dollar issued for this demo. the pool trades xlm against pusd on testnet.", [
        "what is pusd", "pusd", "which tokens", "what can i trade", "what is the pair", "is pusd real", "what tokens does it trade",
        "is it usdc",
    ]),
    ("mainnet", "not yet. plasticity runs on stellar testnet.", [
        "is it on mainnet", "mainnet", "is this live", "which network", "is it real money", "testnet or mainnet",
        "can i use real xlm", "when mainnet",
    ]),
    ("problem", "traders took 24 bps of every dollar from lps on stellar's top xlm/usdc pool. a flat fee can't stop that.", [
        "what problem does it solve", "why does this matter", "why build this", "what is the problem", "why plasticity",
        "who loses money", "what is wrong with flat fees", "why not a flat fee", "what is the use case",
    ]),
    ("whychain", "so nobody can fake the fee. the inputs, the label and the learning are all checked by the contract.", [
        "why on chain", "why put the network on chain", "why not off chain", "why not use an api", "why soroban",
        "what is the point of on chain ml", "why is it on chain",
    ]),
    ("lp", "deposit xlm and pusd to get shares. fees from risky trades stay in the pool for providers.", [
        "how do liquidity providers earn", "can i provide liquidity", "liquidity provider", "how do i deposit",
        "how do lps make money", "what do lps get", "deposit", "withdraw", "how do i withdraw",
    ]),
    ("cost", "a swap with both hidden layers takes about 813,000 instructions, 0.2% of stellar's limit.", [
        "how much gas", "how expensive is it", "cpu cost", "how many instructions", "is it cheap", "gas cost",
        "how much does inference cost", "cost",
    ]),
    ("limits", "the flow comes from our agents, reflector updates every five minutes, and the network has no edge on real flow yet.", [
        "what are the limitations", "limitations", "what doesn't work", "what are the weaknesses", "is it perfect",
        "what are the risks", "honest scope", "what is missing", "does it work on real trades",
    ]),
    ("hackathon", "plasticity is built for build your bridge on stellar passport, in the defi and savings track.", [
        "which hackathon", "hackathon", "is this for a hackathon", "build your bridge", "stellar passport", "which track",
        "what track",
    ]),
    ("howtrade", "open the trade page, create a passkey wallet, get a quote and swap. the fee shows before you sign.", [
        "how do i trade", "how do i swap", "how can i try it", "how do i use it", "swap", "trade", "how to swap xlm",
        "where do i trade", "how do i start",
    ]),
    ("soroban", "soroban is stellar's smart contract platform. the pool, the network and this chatbot are soroban contracts.", [
        "what is soroban", "soroban", "what is a soroban contract", "what blockchain is this", "what is stellar",
        "which chain", "smart contracts",
    ]),
    ("slippage", "the pool refuses a swap if the price moves more than 1% from the quote. that protects the trader.", [
        "what is slippage", "why was my trade skipped", "why did my swap fail", "slippage", "price moved",
        "why did the ai trade fail", "skipped trade", "what does skipped mean",
    ]),
    ("gaming", "a trader can switch address to reset its record, but size, price gap, movement and edge still count.", [
        "can i game it", "can i cheat the fee", "can a trader avoid the fee", "new address", "sybil", "can i reset my record",
        "can i trick the network",
    ]),
    ("code", "yes. the code is on github under the mit license, with every contract, agent and test.", [
        "is it open source", "where is the code", "github", "license", "can i see the code", "source code", "is the code public",
    ]),
    ("thanks", "you're welcome! ask me anything else about plasticity.", [
        "thanks", "thank you", "cool", "nice", "great", "awesome", "ok thanks", "got it", "wow",
    ]),
    ("fallback", "i only know about plasticity. ask me about its fee, the oracle or the ai trader.", [
        "what is the weather", "tell me a joke", "who won the game", "what is bitcoin", "write a poem", "what is 2+2",
        "who is the president", "recommend a movie", "what time is it", "how do i cook rice", "what is ethereum",
        "translate this", "what is the meaning of life", "sing a song", "asdf", "?", "help me with homework",
        "what is love", "who made you", "buy me pizza",
    ]),
]

# Wrappers a person might add around a question.
PREFIXES = ["", "", "", "hey ", "please ", "can you tell me ", "so ", "ok ", "quick question: ", "i want to know "]
SUFFIXES = ["", "", "?", "?", "??", " please", "!"]
