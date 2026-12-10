import { createRouter, createWebHistory, type RouteRecordRaw } from 'vue-router'

declare module 'vue-router' {
  interface RouteMeta {
    /** The page's name, shown in a phone's top bar. */
    title?: string
  }
}

/** Exported for the test. */
export const routes: RouteRecordRaw[] = [
  // The app opens on Transactions (design §4); the query is kept, so a shortcut to `/?new=…` works.
  { path: '/', redirect: '/transactions' },
  {
    path: '/transactions',
    name: 'transactions',
    meta: { title: 'Transactions' },
    component: () => import('../views/TransactionsView.vue'),
  },
  {
    path: '/import',
    name: 'import',
    meta: { title: 'Import' },
    component: () => import('../views/ImportView.vue'),
  },
  {
    path: '/budgets',
    name: 'budgets',
    meta: { title: 'Budgets' },
    component: () => import('../views/BudgetsView.vue'),
  },
  {
    path: '/budgets/:id',
    name: 'budget',
    meta: { title: 'Budget' },
    component: () => import('../views/BudgetView.vue'),
  },
  {
    path: '/accounts',
    name: 'accounts',
    meta: { title: 'Accounts' },
    component: () => import('../views/AccountsView.vue'),
  },
  {
    path: '/tags',
    name: 'tags',
    meta: { title: 'Tags' },
    component: () => import('../views/TagsView.vue'),
  },
  {
    path: '/page-two',
    name: 'page-two',
    meta: { title: 'Page Two' },
    component: () => import('../views/PageTwo.vue'),
  },
  {
    path: '/about',
    name: 'about',
    meta: { title: 'About' },
    component: () => import('../views/AboutView.vue'),
  },
  {
    path: '/settings',
    name: 'settings',
    meta: { title: 'Settings' },
    component: () => import('../views/SettingsView.vue'),
  },
  // Last: any other address (APP-02.2).
  {
    path: '/:pathMatch(.*)*',
    name: 'not-found',
    meta: { title: 'Page not found' },
    component: () => import('../views/NotFoundView.vue'),
  },
]

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes,
})

export default router
