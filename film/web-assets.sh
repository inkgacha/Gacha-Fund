# bash film/web-assets.sh  -> the pictures and clips the site uses, from the same scene. Run film/render.sh first.
set -e
R="${RENDERER:-$HOME/.claude/skills/motion-toolkit/render.mjs}"; O=film/out; D=web/public/film; mkdir -p $D
node "$R" film/film.js $O/still.png --still 12.6,18.6,22.75,30.2,37.45 --dir clean
crop() { ffmpeg -y -loglevel error -i $O/still-$1.png -vf "crop=$2:$2:$3:$4,scale=640:640:flags=lanczos" -c:v libwebp -quality 82 $D/$5.webp; }
crop 0012.6 860 1010 60 seat; crop 0018.6 1000 900 80 pot; crop 022.75 1000 60 40 crank; crop 0030.2 1040 880 40 card; crop 037.45 900 510 180 burn
node "$R" film/film.js $O/ink-raw.mp4 --from 36.95 --seconds 4 --fps 30 --size 1280x720 --dir clean
ffmpeg -y -loglevel error -i $O/ink-raw.mp4 -filter_complex "[0]split[a][b];[a]trim=0:0.7,setpts=PTS-STARTPTS[h];[b]trim=0.7:4,setpts=PTS-STARTPTS[m];[m][h]xfade=transition=fade:duration=0.7:offset=2.6,format=yuv420p" -an -c:v libx264 -preset slow -crf 27 -movflags +faststart $D/ink.mp4
ffmpeg -y -loglevel error -ss 1 -i $D/ink.mp4 -frames:v 1 -c:v libwebp -quality 78 $D/ink.webp
ffmpeg -y -loglevel error -i $O/inkgacha-intro.mp4 -vf "scale=1280:720:flags=lanczos,fps=30" -c:v libx264 -preset slow -crf 26 -pix_fmt yuv420p -c:a aac -b:a 128k -movflags +faststart $D/intro.mp4
ffmpeg -y -loglevel error -ss 43.6 -i $O/inkgacha-intro.mp4 -frames:v 1 -vf scale=1280:-1 -c:v libwebp -quality 82 $D/poster.webp
node "$R" film/film.js $O/banner-bg.png --still 7.4 --size 3000x1000 --dir clean0.27
node "$R" film/film.js $O/og-bg.png --still 7.4 --size 1200x630 --dir clean0.24
ls -la $D
