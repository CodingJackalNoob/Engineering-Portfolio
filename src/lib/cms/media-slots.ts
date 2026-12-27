/** Every place on the site that takes images. Shared by the dashboard and its API. */
export interface MediaSlot {
  ownerType: 'page' | 'project' | 'article';
  /** Fixed for pages; projects and articles use the record's own id. */
  ownerId?: string;
  fieldKey: string;
  label: string;
  multiple: boolean;
}

export const mediaSlots: MediaSlot[] = [
  { ownerType: 'page', ownerId: 'home', fieldKey: 'hero', label: 'Home profile photo', multiple: false },
  { ownerType: 'page', ownerId: 'home', fieldKey: 'moments', label: 'Little moments', multiple: true },
  { ownerType: 'page', ownerId: 'about', fieldKey: 'profile', label: 'About profile photo', multiple: false },
  { ownerType: 'page', ownerId: 'about', fieldKey: 'secondary', label: 'About second photo', multiple: false },
  { ownerType: 'page', ownerId: 'about', fieldKey: 'gallery', label: 'About photo wall', multiple: true },
  { ownerType: 'page', ownerId: 'about', fieldKey: 'postcards', label: 'About postcards', multiple: true },
  { ownerType: 'project', fieldKey: 'cover', label: 'Cover', multiple: false },
  { ownerType: 'project', fieldKey: 'gallery', label: 'Gallery', multiple: true },
  { ownerType: 'article', fieldKey: 'cover', label: 'Cover', multiple: false },
];

export const findMediaSlot = (ownerType: string, ownerId: string, fieldKey: string) =>
  mediaSlots.find((slot) => slot.ownerType === ownerType && slot.fieldKey === fieldKey && (!slot.ownerId || slot.ownerId === ownerId));
