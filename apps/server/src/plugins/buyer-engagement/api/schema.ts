import gql from 'graphql-tag';

/**
 * Shop API only. There is deliberately no Admin API extension: favorites are private to the buyer
 * (ADR-004), so no administrator or seller Role has a query for them.
 */
export const buyerEngagementShopApiSchema = gql`
    type Favorite {
        id: ID!
        createdAt: DateTime!
        productId: ID!
        product: Product!
    }

    type FavoriteList {
        items: [Favorite!]!
        totalItems: Int!
    }

    input FavoriteListOptions {
        skip: Int
        take: Int
    }

    extend type Query {
        "The active Customer's saved Products, newest first. Products that are not visible in this Channel are left out."
        favorites(options: FavoriteListOptions): FavoriteList!
        "Ids of every Product the active Customer has saved, for marking items on listing pages."
        favoriteProductIds: [ID!]!
    }

    extend type Mutation {
        "Saves a Product. Saving one that is already saved is not an error."
        addFavorite(productId: ID!): Favorite!
        "Removes a saved Product. Removing one that is not saved is not an error."
        removeFavorite(productId: ID!): Boolean!
    }
`;
