// TASK-6007: učitaj .sh3d pravim SH3D kodom, ispiši sadržaj, renderiraj kadrove (SunFlow PhotoRenderer)
import com.eteks.sweethome3d.io.HomeFileRecorder;
import com.eteks.sweethome3d.j3d.PhotoRenderer;
import com.eteks.sweethome3d.model.*;
import java.awt.image.BufferedImage; import javax.imageio.ImageIO; import java.io.File;
public class Sh3dTool3 {
  public static void main(String[] a) throws Exception {
    Home home = new HomeFileRecorder(0,false,null,false,true).readHome(a[0]);
    System.out.println("UCITANO: "+home.getName()+" zidova="+home.getWalls().size()+" prostorija="+home.getRooms().size()+" namjestaja="+home.getFurniture().size());
    for (Room r: home.getRooms()) { HomeTexture t=r.getFloorTexture();
      System.out.printf("  room %-8s pod=%s strop=%s povrsina=%.2f m2%n", r.getName(), t==null?"-":t.getName()+" "+t.getWidth()+"x"+t.getHeight(), r.isCeilingVisible(), r.getArea()/10000); }
    int nt=0; for (Wall w: home.getWalls()) { if (w.getLeftSideTexture()!=null) nt++; if (w.getRightSideTexture()!=null) nt++; }
    int sk=0,skt=0,skk=0; for (Wall w: home.getWalls()) for (Baseboard b: new Baseboard[]{w.getLeftSideBaseboard(),w.getRightSideBaseboard()}) if (b!=null && b.getHeight()==10f) { sk++; if (b.getTexture()!=null) skt++; if (b.getTexture()!=null && b.getTexture().getName().startsWith("Sokl")) skk++; }
    System.out.println("  sokl 10 cm: "+sk+" strana, s teksturom: "+skt+", tekstura Sokl Mumbai: "+skk);
    System.out.println("  zidnih strana s teksturom="+nt+" svjetala="+home.getFurniture().stream().filter(p->p instanceof HomeLight).count());
    for (HomePieceOfFurniture p: home.getFurniture()) if (p.getName().contains("greda"))
      System.out.println("  "+p.getName()+" x="+p.getX()+" y="+p.getY()+" elev="+p.getElevation()+" "+p.getWidth()+"x"+p.getDepth()+"x"+p.getHeight());
    for (HomePieceOfFurniture p: home.getFurniture()) if (p instanceof HomeDoorOrWindow && p.getName().contains("Sofija")) {
      HomeDoorOrWindow d=(HomeDoorOrWindow)p; Sash sh=d.getSashes()[0]; boolean m=d.isModelMirrored();
      double lx=(m?1-sh.getXAxis():sh.getXAxis())*d.getWidth()-d.getWidth()/2, ly=sh.getYAxis()*d.getDepth()-d.getDepth()/2;
      double ea=m?Math.PI-sh.getEndAngle():sh.getEndAngle();             // zrcaljenje preslikava kut
      double ex=lx+Math.cos(ea)*sh.getWidth()*d.getWidth(), ey=ly-Math.sin(ea)*sh.getWidth()*d.getWidth(); // Arc2D: y prema gore
      double c=Math.cos(d.getAngle()), s=Math.sin(d.getAngle());
      System.out.printf("  VRATA %s %.0fx%.0f: sarka (%.1f, %.1f), vrh otvorenog krila (%.1f, %.1f)%n", d.getName(), d.getWidth(), d.getHeight(),
        d.getX()+lx*c-ly*s, d.getY()+lx*s+ly*c, d.getX()+ex*c-ey*s, d.getY()+ex*s+ey*c); }
    System.out.println("SVJETLA ("+home.getFurniture().stream().filter(p->p instanceof HomeLight).count()+"):");
    for (HomePieceOfFurniture p: home.getFurniture()) if (p instanceof HomeLight) { HomeLight l=(HomeLight)p; String rn="-";
      for (Room r: home.getRooms()) if (r.containsPoint(l.getX(),l.getY(),0)) rn=r.getName();
      LightSource s0=l.getLightSources().length>0?l.getLightSources()[0]:null;
      System.out.printf(java.util.Locale.ROOT,"  %-28s x=%7.1f y=%7.1f w=%4.1f d=%4.1f h=%3.1f elev=%5.1f dno=%5.1f vrh=%5.1f soba=%-8s boja=%06X mat=%s%n", l.getName(), l.getX(), l.getY(), l.getWidth(), l.getDepth(), l.getHeight(), l.getElevation(), l.getGroundElevation(), l.getGroundElevation()+l.getHeight(), rn, s0==null?0:s0.getColor(), java.util.Arrays.toString(l.getLightSourceMaterialNames())); }
    int ok=0; for (HomePieceOfFurniture p: home.getFurniture()) if (p instanceof HomeLight) { float strop=home.getWallHeight(); if (p.getGroundElevation()>=strop-1 && p.getGroundElevation()<strop) ok++; }
    System.out.println("PROVJERA #634: strop="+home.getWallHeight()+" cm, paneli s dnom u [strop-1, strop): "+ok+"/"+home.getFurniture().stream().filter(p->p instanceof HomeLight).count());
    for (Room r: home.getRooms()) System.out.printf(java.util.Locale.ROOT,"  PROSTORIJA %-8s %.2f m2 svjetala=%d%n", r.getName(), r.getArea()/10000, home.getFurniture().stream().filter(p->p instanceof HomeLight && r.containsPoint(p.getX(),p.getY(),0)).count());
    for (HomePieceOfFurniture p: home.getFurniture()) if (p.getName().startsWith("Krevet")||p.getName().equals("Wardrobe")||p.getName().startsWith("Shower")||p.getName().startsWith("Jubidoor"))
      System.out.printf(java.util.Locale.ROOT,"  KOMAD %-55s x=%6.1f y=%6.1f %5.1fx%5.1fx%5.1f elev=%5.1f kut=%3.0f%n", p.getName(), p.getX(), p.getY(), p.getWidth(), p.getDepth(), p.getHeight(), p.getElevation(), Math.toDegrees(p.getAngle()));
    for (Wall w: home.getWalls()) { String o=w.getProperty("opis"); if (o!=null) System.out.printf(java.util.Locale.ROOT,"  ZID %-50s (%.1f,%.1f)-(%.1f,%.1f) deb=%.1f vis=%.0f%n", o, w.getXStart(), w.getYStart(), w.getXEnd(), w.getYEnd(), w.getThickness(), w.getHeight()); }
    for (Wall w: home.getWalls()) for (Baseboard b: new Baseboard[]{w.getLeftSideBaseboard(),w.getRightSideBaseboard()}) if (b!=null && b.getTexture()!=null && b.getTexture().getName().contains("Ayazma")) System.out.printf(java.util.Locale.ROOT,"  PLOCICE DO POLA: zid (%.0f,%.0f)-(%.0f,%.0f) visina %.1f cm%n", w.getXStart(), w.getYStart(), w.getXEnd(), w.getYEnd(), b.getHeight());
    for (Wall w: home.getWalls()) for (HomeTexture t: new HomeTexture[]{w.getLeftSideTexture(),w.getRightSideTexture()}) if (t!=null) System.out.printf(java.util.Locale.ROOT,"  PLOCICE DO STROPA: zid (%.0f,%.0f)-(%.0f,%.0f) %s %.1fx%.1f%n", w.getXStart(), w.getYStart(), w.getXEnd(), w.getYEnd(), t.getName(), t.getWidth(), t.getHeight());
    System.out.println("VRATA/PROZORI:");
    for (HomePieceOfFurniture p: home.getFurniture()) if (p instanceof HomeDoorOrWindow)
      System.out.printf(java.util.Locale.ROOT,"  %-48s x=%6.1f y=%6.1f %5.1fx%5.1f kut=%3.0f zrcaljeno=%s%n", p.getName(), p.getX(), p.getY(), p.getWidth(), p.getHeight(), Math.toDegrees(p.getAngle()), p.isModelMirrored());
    if (a.length>1 && a[1].equals("render")) {
      if (System.getProperty("prazno")!=null) for (HomePieceOfFurniture p: home.getFurniture())
        if (!(p instanceof HomeLight) && !(p instanceof HomeDoorOrWindow) && !p.getName().contains("greda") && !p.getName().contains("Jubidoor")) p.setVisible(false);
      String sakr=System.getProperty("sakrij"); if (sakr!=null) for (HomePieceOfFurniture p: home.getFurniture()) for (String n: sakr.split("\\|")) if (!n.isEmpty() && p.getName().contains(n)) p.setVisible(false); // TASK-6013: samo render, npr. ormar u kojem bi stajala kamera
      String sc=System.getProperty("strop"); if (sc!=null) for (Room r: home.getRooms()) r.setCeilingColor(Integer.parseInt(sc,16)); // TASK-6013: boja stropa (Room.ceilingColor, hex RRGGBB)
      if (System.getProperty("dopuna")!=null) home.getEnvironment().setCeillingLightColor(Integer.parseInt(System.getProperty("dopuna"),16));
      String ob=System.getProperty("odboj"); if (ob!=null) for (HomePieceOfFurniture p: home.getFurniture()) if (p instanceof HomeLight) { // samo render: odbijeno svjetlo s poda (SunFlow ovdje nema GI)
        HomeLight l=(HomeLight)p; float z=-(l.getGroundElevation()-Float.parseFloat(ob))/l.getHeight(); l.setLightSources(new LightSource[]{new LightSource(0.5f,0.5f,z,0xFFD1A3,0.002f)}); }
      String bl=System.getProperty("bljesak"); if (bl!=null) { String[] q=bl.split(","); // samo render: pomoćno svjetlo iza kamere (prostorija bez rasvjete); posuđuje izvor jednog panela, model se ne mijenja
        for (HomePieceOfFurniture p: home.getFurniture()) if (p instanceof HomeLight && p.getName().contains("Kuhinja 1")) { HomeLight l=(HomeLight)p;
          float bx=Float.parseFloat(q[0]),by=Float.parseFloat(q[1]),bz=Float.parseFloat(q[2]);
          l.setLightSources(new LightSource[]{new LightSource((bx-l.getX())/l.getWidth()+0.5f,(by-l.getY())/l.getDepth()+0.5f,(bz-l.getGroundElevation())/l.getHeight(),0xFFD1A3,Float.parseFloat(q.length>4?q[4]:"0.3"))}); l.setLightSourceMaterialNames(new String[0]); l.setPower(Float.parseFloat(q[3])); } }
      String pw=System.getProperty("snaga"); if (pw!=null) for (HomePieceOfFurniture p: home.getFurniture()) if (p instanceof HomeLight && !(bl!=null && p.getName().contains("Kuhinja 1"))) ((HomeLight)p).setPower(Float.parseFloat(pw));
      int W=Integer.parseInt(a[2]), H=Integer.parseInt(a[3]); PhotoRenderer.Quality q=PhotoRenderer.Quality.valueOf(a[4]);
      for (int i=5;i<a.length;i++) { String[] v=a[i].split(","); // out,x,y,z,tx,ty,pitch,fov
        ObserverCamera c=home.getObserverCamera(); home.setCamera(c);
        float x=Float.parseFloat(v[1]),y=Float.parseFloat(v[2]),tx=Float.parseFloat(v[4]),ty=Float.parseFloat(v[5]);
        c.setFixedSize(true); c.setX(x); c.setY(y); c.setZ(Float.parseFloat(v[3])); c.setYaw((float)Math.atan2(-(tx-x),(ty-y)));
        c.setPitch(Float.parseFloat(v[6])); c.setFieldOfView(Float.parseFloat(v[7])); c.setTime(Long.parseLong(System.getProperty("vrijeme","1762520400000"))); c.setLens(Camera.Lens.PINHOLE);
        BufferedImage img=new BufferedImage(W,H,BufferedImage.TYPE_INT_RGB); long t0=System.currentTimeMillis();
        PhotoRenderer r=new PhotoRenderer(home,q); r.render(img,c,null); r.dispose();
        ImageIO.write(img,"png",new File(v[0])); System.out.println("RENDER "+v[0]+" "+(System.currentTimeMillis()-t0)/1000.0+" s"); }
    }
    System.exit(0);
  }
}
