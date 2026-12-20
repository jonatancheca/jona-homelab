export interface FavoriteInput {
  name: string
  url: string
  order?: number
  active?: boolean
}

export interface Favorite extends Required<FavoriteInput> {
  id: string
  createdAt: string
  updatedAt: string
}

export interface FavoriteList {
  items: Favorite[]
  warning: string
}
