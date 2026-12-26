export { organizations } from './api/organizations';
export { withOrganization, restoreChoice } from './model/active-organization';
export const roles = {
  OWNER: 'Владелец',
  MANAGER: 'Менеджер',
  TRADER: 'Участник торгов',
  VIEWER: 'Наблюдатель',
};
