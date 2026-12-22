# jgexpenses

Shared expense tracking for small groups, usable offline, with a private bank inbox for each person.

## Language

**Net balance**:
What one member is owed or owes across a whole group, in the group's base currency.
_Avoid_: Total, position

**Debt**:
An amount one member owes another after the group's net balances have been simplified into the fewest practical payments.
_Avoid_: IOU, transfer

**Settlement**:
A recorded payment from one member to another that clears all or part of a debt. Settling up with several people records one settlement for each.
_Avoid_: Repayment, reimbursement

**Former member**:
Someone who has left a group with a zero net balance. Their past expenses stay in the group's history, and no later change may give them a balance again.
_Avoid_: Removed user, inactive member

**Bank transaction**:
A purchase imported from one person's bank statement, visible only to them. It waits in their bank inbox until they split or dismiss it, and can be split once.
_Avoid_: Bank row, inbox item
