cd ~/Developer/shopp
git fetch origin
git subtree split --prefix=shopp-node-postgres/server origin/main -b deploy-heroku-shopp
git push heroku-shopp deploy-heroku-shopp:main
