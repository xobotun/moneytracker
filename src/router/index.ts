import { createRouter, createWebHistory } from 'vue-router'
import HomeView from '../views/HomeView.vue'

declare module 'vue-router' {
  interface RouteMeta {
    /** The page's name, shown in a phone's top bar. */
    title?: string
  }
}

const router = createRouter({
  history: createWebHistory(import.meta.env.BASE_URL),
  routes: [
    {
      path: '/',
      name: 'home',
      meta: { title: 'Home' },
      component: HomeView,
    },
    {
      path: '/transactions',
      name: 'transactions',
      meta: { title: 'Transactions' },
      component: () => import('../views/TransactionsView.vue'),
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
  ],
})

export default router
