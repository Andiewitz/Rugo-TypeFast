FROM node:22-alpine AS build
WORKDIR /app
# client/app has no lockfile of its own (the repo uses npm workspaces), so
# install from its manifest rather than npm ci.
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build

FROM nginx:alpine
ENV PORT=8080
RUN rm -f /etc/nginx/conf.d/default.conf
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
CMD ["nginx", "-g", "daemon off;"]
