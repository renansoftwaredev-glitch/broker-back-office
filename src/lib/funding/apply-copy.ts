// Task F2-C1 (funding F-2 spec §6.2, §6.5): the words of the online application's new questions (step 2's two groups, step 4's home
// address) and the staff form's. Kept apart from link-copy.ts, which lane 1's F2-B edits at the same time; the page's other words stay
// LINK_COPY's. Every line is read by a business owner on a phone: plain words, a hint where one helps, "(optional)" on what may be left
// blank. tests/unit/funding/apply-copy.test.ts runs each through the claims check. Pure, and safe for the browser.
export const APPLY_COPY = {
  // the route: step 2 is longer now; step 4 holds the home address too
  hintBusiness: "About 5 minutes",
  stepStatements: "Statements and your details",
  hintStatements: "Last 3 months and your address",
  // step 2: its line (each group says "Lenders ask these first." itself) and its groups
  businessLead: "A note appears under an answer when it changes which lenders can help.",
  groupBusiness: "The business",
  groupWhere: "Where the business is",
  groupMoney: "Money and place of business",
  groupLead: "Lenders ask these first.",
  // Where the business is
  businessStreet: "Business street address",
  city: "City",
  state: "State",
  zip: "ZIP code",
  moreContact: "Add a business phone or website (optional)",
  locationPhone: "Business phone (optional)",
  website: "Website (optional)",
  websiteHint: "Just the address, like brightline.com.",
  formedIn: "State where the business was formed",
  formedInHint: "Often the same state. Your formation papers say which.",
  // Money and place of business
  annualSales: "Sales in the last 12 months",
  annualSalesHint: "Your best estimate. Your bank statements confirm it.",
  cardSales: "Card sales in a typical month (optional)",
  cardSalesHint: "Leave blank if you do not take cards.",
  place: "Your place of business",
  placeRent: "We rent it",
  placeMortgage: "We have a mortgage on it",
  placeNeither: "Neither",
  placeCurrent: "Are the payments up to date?",
  yes: "Yes",
  no: "No",
  placePayment: "Monthly rent or mortgage payment (optional)",
  landlord: "Landlord or mortgage company (optional)",
  moreLandlord: "Add a contact person and phone",
  landlordContact: "Contact person (optional)",
  landlordPhone: "Their phone (optional)",
  seasonal: "Are your sales seasonal?",
  seasonalHint: "Some months much busier than others.",
  hasAdvances: "Do you have loans or advances now?",
  hasAdvancesHint: "Any business loan or cash advance you are still paying back.",
  advanceOf: "Loan or advance {n}",
  advanceLender: "Lender",
  advanceBalance: "Balance now",
  advanceBalanceHint: "What is still owed today",
  morePayment: "Add the payment (optional)",
  advancePayment: "Payment (optional)",
  advanceEvery: "How often (optional)",
  addAdvance: "Add another loan or advance",
  removeAdvance: "Remove loan or advance {n}",
  // step 4: the applicant's home address, above the secure details
  homeTitle: "Your home address",
  homeLead: "Lenders ask where each owner lives.",
  street: "Street address",
  homePhone: "Home phone (optional)",
  // the staff form: the same questions, all optional for staff
  staffHome: "Home address (optional)",
} as const;
