/** Generic sample issue. Every name in the magazine is a placeholder. */
export const PAGE_COUNT = 12;

export const PAGE_ASPECT = 792 / 612;

export interface Section {
  page: number;
  title: string;
  dek: string;
}

export const SECTIONS: Section[] = [
  { page: 1, title: "Cover", dek: "Live Local" },
  { page: 2, title: "Welcome to Your Brokerage", dek: "Your next move begins here" },
  { page: 3, title: "The Market Insider", dek: "Featured local listings" },
  { page: 4, title: "Local Charm & Community Guide", dek: "Parks, history and local favourites" },
  { page: 5, title: "Date Night in Your Community", dek: "Dining and evenings for two" },
  { page: 6, title: "Featured Local Partner", dek: "Kitchen & home showcase" },
  { page: 7, title: "Every Home Has a Story", dek: "Selling with confidence" },
  { page: 8, title: "Top Home Improvements", dek: "Boost your property value" },
  { page: 9, title: "The Homebuyer Checklist", dek: "Before making an offer" },
  { page: 10, title: "Choosing the Right Lawyer", dek: "Buying and selling safely" },
  { page: 11, title: "Dream Home Checklist", dek: "Plus a local finance specialist" },
  { page: 12, title: "Back Cover", dek: "Corporate Communications" },
];

export function pageSrc(page: number): string {
  return `/pages/page-${String(page).padStart(2, "0")}.webp`;
}

export function thumbSrc(page: number): string {
  return `/pages/thumb-${String(page).padStart(2, "0")}.webp`;
}
