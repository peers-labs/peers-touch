import './profile-cover.css';

/** Shared empty state; hosts own cover size, custom images and edit actions. */
export function EmptyProfileCover() {
  return <div className="pt-empty-profile-cover" data-empty-profile-cover aria-hidden="true" />;
}
