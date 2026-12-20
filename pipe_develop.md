cd ~/Developer/shopp
git switch develop
git status
git add .
git commit -m "playlists"
git push origin develop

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

cd ~/Developer/shopp/shopp-backend-eu
git switch main
git status --short
git remote get-url heroku
git push heroku main

curl -i https://shopp-backend-eu-9ea672946be0.herokuapp.com/api/ready
curl -i https://shopp-backend-eu-9ea672946be0.herokuapp.com/api/v1/link-library
