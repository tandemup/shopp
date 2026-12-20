# cd ~/Developer/shopp/shopp-node-postgres

# docker compose up -d --build

# docker compose ps

# docker compose port api 3000

# EXPO_PUBLIC_BACKEND_PROVIDER=node

# EXPO_PUBLIC_API_URL=http://localhost:3001

cd ~/Developer/shopp/shopp-node-postgres
docker compose up -d --build api
docker compose ps
docker compose logs -f api
