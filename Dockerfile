FROM electronuserland/builder:wine

WORKDIR /project

CMD ["sh", "-c", "npm install && npm run dist"]
