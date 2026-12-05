import { defineModule } from '@fraitube/app-api'
import { NAV_ORDER } from '../../sideNav'

export const playlistsModule = defineModule({
  id: 'playlists',
  routes: [
    {
      path: '/playlists',
      name: 'playlists',
      title: 'Playlists',
      component: () => import('./PlaylistsPage.vue')
    },
    {
      path: '/playlist/:playlistId',
      name: 'playlist',
      title: 'Playlist',
      component: () => import('./PlaylistPage.vue')
    }
  ],
  nav: [{ route: 'playlists', label: 'Playlists', order: NAV_ORDER.playlists, icon: 'playlists' }],
  frame: () => import('./AddToPlaylistDialog.vue')
})
