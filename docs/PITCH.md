# Flinch: pitch

## The idea in one line

The first AI that runs inside a Stellar contract: a neural network compiled into the wallet itself, reading its inputs from the ledger, deciding real payments in the same transaction.

## Why that matters

Almost every "AI agent" on a blockchain today is a model on a server holding a key. Whoever runs the server decides, and whoever feeds it decides what it sees. The few networks that have run inside contracts on other chains judged inputs a trusted party typed in. Flinch's network reads only on-chain state (the wallet's own history, the payment's arguments, the ledger clock), so no caller and no operator can change its picture of the world. Anyone can rerun the same forward pass and get the same answer.

## The problem it solves first

A scam payment is a payment the owner authorized. Someone texts from a "new number", says they are your son and need money today, and you send it. On a bank rail there is sometimes a way back: banks hold first payments to new payees, and some countries now force refunds. On a blockchain there is none. A stablecoin payment is final the moment it lands, and every wallet that warns you does so before you sign, from a list of addresses already known to be bad. A fresh scam address is on no list.

## Why it can't be done today on Stellar

- Wallet warnings stop at the signature. After that the money is gone.
- Native claimable balances let a payee claim at once, and a contract account cannot create them anyway.
- The smart-account library's recipient policy allows or blocks against a hand-kept list of up to 20 addresses. It cannot say "wait", and it cannot learn who is new.
- No contract on Stellar holds a payment for a window, lets only the sender pull it back, and decides by itself which payments need that.

## How it works

1. You create a wallet with a passkey. No seed phrase.
2. Every payment you authorize passes through a policy contract installed on your wallet. It keeps your own payment history in its storage: who you have paid, your usual amount, how many payments and new payees in the last hour and day.
3. A small neural network compiled into the policy reads twelve features of this payment from that storage and outputs a score. The weights are bits; inference is integer only, and it runs inside the authorization itself.
4. Low score: the payment goes straight through.
5. High score: the wallet refuses a direct transfer. The payment has to go into a hold contract for 24 hours, and the app shows why ("first payment to this person", "6x your usual amount").
6. During the window, only you can pull it back. After it, anyone can release it to the payee.
7. When a held payment matures without a recall, that payee becomes trusted, and the next payment to them is instant. Your trust list builds itself from payments that cleared.

## Why Stellar is load-bearing

- Smart accounts with installable policies are what let a model sit inside the authorization of every payment, from any app.
- Cheap, fast payments make a second step (hold, then release) affordable for everyday amounts.
- Passkey wallets make this usable by someone who will never write down a seed phrase.
- The model's verdict is recomputable by anyone from public state. There is no scoring server to trust or to go down.

## Demo

1. Create a wallet with a passkey on testnet.
2. Pay "Mum", paid before and trusted: instant.
3. Pay a new number 6x the usual amount: Flinch holds it and shows three reasons. The hold transaction is on the explorer.
4. Tap Pull back: the money is back in one transaction.
5. Try to skip the hold with a hand-built direct transfer: the wallet refuses with `RequiresHold`.
6. Let a held payment mature (demo window of two minutes, labelled as such): the payee becomes trusted and the next payment is instant.
7. Show the decision event: score, reasons, model hash. Show the measured cost of one inference.

## Who uses it

People who send stablecoins to family and friends, and the wallets that serve them. The first user is anyone holding USDC in a passkey wallet who is one convincing message away from losing it.

## Projected score on a four-part rubric

| Part | Out of | Projection | Why |
|---|---|---|---|
| Working product | 30 | 27 | Every piece is small and testable on testnet |
| Innovation | 25 | 21 | The first neural network inside a Stellar contract, with inputs read only from chain state; holding risky first payments is old in banking |
| Market fit | 25 | 18 | The loss is real and large, but there are no users yet |
| Code quality | 20 | 18 | One inference implementation shared by the trainer and the contract, budget tests, adversarial tests |
| **Total** | **100** | **84** | |

## Limits

- Holding first payments is standard practice in banking. We claim only the on-chain version: enforced by the wallet, recomputable by anyone, no operator.
- The labels are a community directory and the public history covers about 13 months. If the network does not beat a plain rule, the rule ships and we say so.
- A hold costs a payee time. The trust list and the per-wallet setting keep that cost on first and unusual payments.
- Testnet only.

## Day-one checks that could change this

1. One inference costs under 1M instructions.
2. The account's `execute` path can be covered, or a build without it works with the wallet kit.
3. The dataset yields at least 1,000 usable scam payments with payer histories.
4. The network beats the baseline rule at the same false-hold rate.
